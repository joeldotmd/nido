import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createId,
  createNidoPageDocument,
  ensureItemId,
  moveToTrash,
  refreshNestCatalog,
  updateSettings,
} from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { runContentReadByIdCommand, runContentReadCommand } from "./content-read.js";
import { runFindCommand } from "./find.js";

describe("content read CLI on real files", () => {
  test("writes the body of a Page with invalid metadata and warns about it", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-cli-read-"));
    try {
      await writeFile(join(root, "broken.md"), "---\nnido:\n  id: not-a-uuid\n---\n# Broken\n");
      const written: string[] = [];
      const errors: string[] = [];
      const success = await runContentReadCommand("broken.md", {
        rootPath: root,
        write: (content) => written.push(content),
        print: () => undefined,
        printError: (line) => errors.push(line),
        iconMode: "none",
      });

      expect(success).toBe(true);
      expect(written).toEqual(["# Broken\n"]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toStartWith("Unable to read this Page's metadata: ");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("nido read --id", () => {
  // The work Nest's client Project in the full sample Home.
  const PROJECT_ID = "01900000-0000-7000-8000-000000000010";

  let root = "";
  let env: Record<string, string> = {};
  let workPath = "";

  // Building the full sample Home, or a first catalog of its Nests, can take over 5s on a
  // busy Windows runner, where every package's tests run at once. They run in hooks with a 15s
  // limit, so the test's own limit covers only what it checks.
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "nido-cli-read-id-"));
    const home = await buildSampleHome(join(root, "sample"), { variant: "full" });
    // Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
    env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
    workPath = home.nests[1]!.path;
  }, 15_000);

  // A file the catalog's last refresh saw before it had an ID.
  beforeEach(async () => {
    await writeFile(join(workPath, "plain.txt"), "Plain text\n");
    await refreshNestCatalog(workPath, { source: "on-demand" });
  }, 15_000);

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const read = async (id: string) => {
    const written: string[] = [];
    const errors: string[] = [];
    const ok = await runContentReadByIdCommand(id, {
      env,
      write: (content) => written.push(content),
      print: () => undefined,
      printError: (line) => errors.push(line),
      iconMode: "ascii",
    });
    return { ok, written: written.join(""), errors };
  };

  test("reads the item in whichever Nest has it", async () => {
    // The file gets its ID by opening it, after the catalog's last refresh.
    const { id: plainId } = await ensureItemId(workPath, "plain.txt");
    expect(await read(plainId)).toMatchObject({ ok: true, written: "Plain text\n" });
    const listed: string[] = [];
    await runFindCommand("plain", {
      rootPath: workPath,
      print: (line) => listed.push(line),
      printError: (line) => listed.push(line),
      iconMode: "ascii",
    });
    expect(listed.join("\n")).toContain("plain.txt");

    const found = await read(PROJECT_ID);
    expect(found.ok).toBe(true);
    expect(found.written).toStartWith("# Project Name\n");
  });

  // A miss walks every Nest again before it answers, so these get their own test.
  test("says where a removed item was last seen, or that no Nest has the ID", async () => {
    // The catalog's history remembers where an item it saw was removed.
    await rm(join(workPath, "projects", "client-project"), { recursive: true });
    await refreshNestCatalog(workPath, { source: "on-demand" });
    expect(await read(PROJECT_ID)).toEqual({
      ok: false,
      written: "",
      errors: [
        `[!] Unable to find an item with ID "${PROJECT_ID}". It was last seen at \`projects/client-project\`.`,
      ],
    });
    expect((await read("01900000-0000-7000-8000-00000000ffff")).errors).toEqual([
      '[!] Unable to find an item with ID "01900000-0000-7000-8000-00000000ffff".',
    ]);
  });
});

describe("nido read on items in the trash", () => {
  const LETTER_ID = "019a4b2e-0000-7000-8000-0000000000c1";
  const NOTES_ID = "019a4b2e-0000-7000-8000-0000000000c2";

  let root = "";
  let nest = "";
  let env: Record<string, string> = {};

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "nido-cli-read-trash-"));
    const home = join(root, "home");
    nest = join(home, "nests", "notes");
    const nestId = createId();
    await mkdir(join(home, ".nido"), { recursive: true });
    await writeFile(
      join(home, ".nido", "home.json"),
      JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "notes", path: "nests/notes" }] }),
    );
    await mkdir(join(nest, ".nido"), { recursive: true });
    await writeFile(
      join(nest, ".nido", "nest.json"),
      JSON.stringify({ version: 1, id: nestId, displayName: "notes", purpose: "personal" }),
    );
    await mkdir(join(nest, "inbox", "receipts", "notes"), { recursive: true });
    await writeFile(join(nest, "inbox", "draft.txt"), "Dear Sam,\n");
    await writeFile(
      join(nest, "inbox", "letter.md"),
      createNidoPageDocument(LETTER_ID, "# Letter\n"),
    );
    await writeFile(
      join(nest, "inbox", "receipts", "notes", "page.md"),
      createNidoPageDocument(NOTES_ID, "# Notes\n"),
    );
    await refreshNestCatalog(nest);
    env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const TRASHED = new Date("2026-12-01T09:00:00.000Z");
  // 12 days and 22 hours left under the default 30 days, which reads "13 days".
  const NOW = new Date("2026-12-18T11:00:00.000Z");
  const trash = (path: string) =>
    moveToTrash(nest, path, { authority: "local-cli", now: () => TRASHED });
  const deletedIn13Days = "It will be deleted permanently in 13 days.";

  const sink = () => {
    const written: string[] = [];
    const errors: string[] = [];
    const deps = {
      write: (content: string) => written.push(content),
      print: (line: string) => written.push(`${line}\n`),
      printError: (line: string) => errors.push(line),
      iconMode: "ascii" as const,
      now: NOW,
      env,
    };
    return { deps, out: () => ({ written: written.join(""), errors }) };
  };

  // Piped, as `interactive` isn't set: stdout is the content alone.
  const read = async (path: string, rootPath = join(nest, "inbox")) => {
    const { deps, out } = sink();
    const ok = await runContentReadCommand(path, { ...deps, rootPath });
    return { ok, ...out() };
  };

  const readById = async (id: string) => {
    const { deps, out } = sink();
    const ok = await runContentReadByIdCommand(id, { ...deps, env });
    return { ok, ...out() };
  };

  test("reads a trashed item, saying first on stderr that it's in the trash", async () => {
    await trash("inbox/draft.txt");

    expect(await read("draft.txt")).toEqual({
      ok: true,
      written: "Dear Sam,\n",
      errors: [`[!] \`draft.txt\` is in the trash. ${deletedIn13Days}`],
    });
  });

  test("says only that it's in the trash when items stay until deleted", async () => {
    await trash("inbox/draft.txt");
    await updateSettings(join(root, "home"), { set: { "trash.retention": "never" } });

    expect((await read("draft.txt")).errors).toEqual(["[!] `draft.txt` is in the trash."]);
  });

  test("reads a live item, saying when an item with its path is in the trash", async () => {
    expect(await read("draft.txt")).toEqual({ ok: true, written: "Dear Sam,\n", errors: [] });

    await trash("inbox/draft.txt");
    await writeFile(join(nest, "inbox", "draft.txt"), "Dear Alex,\n");

    expect(await read("draft.txt")).toEqual({
      ok: true,
      written: "Dear Alex,\n",
      errors: ["An item with this path is also in the trash. Run `nido trash list` to see it."],
    });
  });

  test("names the earlier item when several were trashed from the path", async () => {
    await trash("inbox/draft.txt");
    await writeFile(join(nest, "inbox", "draft.txt"), "Dear Alex,\n");
    await trash("inbox/draft.txt");

    expect(await read("draft.txt")).toEqual({
      ok: true,
      written: "Dear Alex,\n",
      errors: [
        `[!] \`draft.txt\` is in the trash. ${deletedIn13Days}`,
        "An earlier item with this path is also in the trash. Run `nido trash list` to see it.",
      ],
    });
  });

  test("refuses a path inside a trashed folder", async () => {
    await trash("inbox/receipts");

    expect(await read("receipts/notes")).toEqual({
      ok: false,
      written: "",
      errors: [
        "[!] Unable to read `receipts/notes`: it's inside `receipts`, which is in the trash.",
      ],
    });
  });

  test("reads a trashed item by its ID, and refuses an ID inside a trashed folder", async () => {
    await trash("inbox/letter.md");
    await trash("inbox/receipts");

    expect(await readById(LETTER_ID)).toEqual({
      ok: true,
      written: "# Letter\n",
      errors: [`[!] \`inbox/letter.md\` is in the trash. ${deletedIn13Days}`],
    });
    expect(await readById(NOTES_ID)).toEqual({
      ok: false,
      written: "",
      errors: [
        "[!] Unable to read `inbox/receipts/notes`: it's inside `inbox/receipts`, which is in the trash.",
      ],
    });
  });

  test("reads outside a Nest as before", async () => {
    const outside = join(root, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "plain.txt"), "Plain\n");

    expect(await read("plain.txt", outside)).toEqual({ ok: true, written: "Plain\n", errors: [] });
    expect(await read("gone.txt", outside)).toEqual({
      ok: false,
      written: "",
      errors: ["[!] Unable to read `gone.txt`: it doesn't exist."],
    });
  });
});
