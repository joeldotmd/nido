import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { listTrash, moveToTrash } from "@nido/core";
import {
  buildSampleHome,
  temporaryLocatorEnv,
  useTemporaryHome,
  type SampleNest,
} from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runDelete } from "./delete.js";
import { runTrashEmpty } from "./trash.js";

const CLI = resolve(import.meta.dir, "..", "index.ts");

let root = "";
let nest: SampleNest;
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-delete-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!;
  await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "x".repeat(1_000));
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
});

afterEach(async () => {
  configureCliColor("never");
  await rm(root, { recursive: true, force: true });
});

/** Runs a command with `answer` to the question, or with no terminal when it's "no-terminal". */
async function run(
  command: (deps: Parameters<typeof runTrashEmpty>[0]) => Promise<boolean>,
  answer: boolean | "no-terminal",
  cwd = nest.path,
) {
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const ok = await command({
    cwd,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    interactive: answer !== "no-terminal",
    confirm: async (line) => {
      asked.push(line);
      return answer === true;
    },
  });
  return { ok, out, err, asked };
}

const deleting =
  (path: string, trashed = false) =>
  (deps: Parameters<typeof runDelete>[2]) =>
    runDelete(path, { trashed }, deps);

async function folderWith(path: string, items: number): Promise<void> {
  await mkdir(join(nest.path, path), { recursive: true });
  for (let index = 0; index < items; index++) {
    await writeFile(join(nest.path, path, `note-${index}.md`), "# Note\n");
  }
}

async function trashFiles(count: number): Promise<void> {
  for (let index = 0; index < count; index++) {
    const path = join(nest.path, "inbox", `old-${index}.txt`);
    await writeFile(path, "old\n");
    await moveToTrash(nest.path, path, { authority: "local-cli" });
  }
}

describe("nido delete", () => {
  test("asks about a file, then deletes it and prints the path as typed", async () => {
    const result = await run(deleting("inbox/boarding-pass.pdf"), true);

    expect(result).toEqual({
      ok: true,
      out: ["Deleted `inbox/boarding-pass.pdf`"],
      err: [],
      asked: ["This will permanently delete `inbox/boarding-pass.pdf`. Continue?"],
    });
    expect(await readdir(join(nest.path, "inbox"))).not.toContain("boarding-pass.pdf");
    expect(await listTrash(nest.path)).toEqual([]);
  });

  test("counts a folder's items: none, one, and many", async () => {
    await folderWith("inbox/empty", 0);
    await folderWith("inbox/one", 1);
    await folderWith("inbox/many", 14);

    const asked = [];
    for (const path of ["inbox/empty", "inbox/one", "inbox/many"]) {
      asked.push(...(await run(deleting(path), false)).asked);
    }
    expect(asked).toEqual([
      "This will permanently delete the `inbox/empty` folder. Continue?",
      "This will permanently delete the `inbox/one` folder and its (1) item. Continue?",
      "This will permanently delete the `inbox/many` folder and all of its (14) items. Continue?",
    ]);
  });

  test("adds the version-history sentence before Continue?", async () => {
    await folderWith("code/app/notes", 0);

    const inside = await run(deleting("code/app/README.md"), false);
    const top = await run(deleting("code/app"), false);

    expect(inside.asked).toEqual([
      "This will permanently delete `code/app/README.md`. You can still find earlier versions in this Nest's version history. Continue?",
    ]);
    expect(top.asked[0]).toMatch(
      /^This will permanently delete the `code\/app` folder and all of its \(\d+\) items\. The version history for this folder will be deleted too\. Continue\?$/,
    );
  });

  test("No changes nothing, prints nothing, and succeeds", async () => {
    const result = await run(deleting("inbox/boarding-pass.pdf"), false);

    expect(result).toMatchObject({ ok: true, out: [], err: [] });
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("with no terminal it asks nothing, deletes nothing, and fails", async () => {
    const result = await run(deleting("inbox/boarding-pass.pdf"), "no-terminal");

    expect(result).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to delete `inbox/boarding-pass.pdf`: confirmation requires a terminal. Run `nido delete inbox/boarding-pass.pdf` in a terminal.",
      ],
      asked: [],
    });
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("prints Core's sentence for a missing item, before asking", async () => {
    const result = await run(deleting("inbox/gone.pdf"), true);

    expect(result.ok).toBe(false);
    expect(result.asked).toEqual([]);
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toStartWith("Unable to delete `inbox/gone.pdf`");
  });

  test("refuses outside a Nest", async () => {
    const outside = join(root, "elsewhere");
    await mkdir(outside);

    const result = await run(deleting("inbox/boarding-pass.pdf"), true, outside);

    expect(result).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to delete `inbox/boarding-pass.pdf`: the current path is outside a registered Nido Nest.",
      ],
      asked: [],
    });
  });

  test("refuses the Nest itself with its own line, asking nothing", async () => {
    const result = await run(deleting("."), true);

    expect(result).toEqual({
      ok: false,
      out: [],
      err: ["Unable to delete a Nest: `nido delete` only deletes items inside it."],
      asked: [],
    });
    expect(await readdir(nest.path)).toContain("inbox");
  });
});

describe("nido delete --trashed", () => {
  test("asks, then deletes the trashed item and keeps the Nest's own item", async () => {
    await moveToTrash(nest.path, "inbox/boarding-pass.pdf", { authority: "local-cli" });
    await writeFile(join(nest.path, "inbox/boarding-pass.pdf"), "new");

    const result = await run(deleting("inbox/boarding-pass.pdf", true), true);

    expect(result).toEqual({
      ok: true,
      out: ["Deleted `inbox/boarding-pass.pdf`"],
      err: [],
      asked: ["This will permanently delete `inbox/boarding-pass.pdf`. Continue?"],
    });
    expect(await listTrash(nest.path)).toEqual([]);
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
  });

  test("keeps --trashed in the command it suggests with no terminal", async () => {
    await moveToTrash(nest.path, "inbox/boarding-pass.pdf", { authority: "local-cli" });

    const result = await run(deleting("inbox/boarding-pass.pdf", true), "no-terminal");

    expect(result.err).toEqual([
      "Unable to delete `inbox/boarding-pass.pdf`: confirmation requires a terminal. Run `nido delete --trashed inbox/boarding-pass.pdf` in a terminal.",
    ]);
    expect(await listTrash(nest.path)).toHaveLength(1);
  });
});

describe("nido trash empty", () => {
  test("on an empty trash asks nothing and says so, even with no terminal", async () => {
    const result = await run(runTrashEmpty, "no-terminal");

    expect(result).toEqual({ ok: true, out: ["Trash is empty"], err: [], asked: [] });
  });

  test("asks about one item, then deletes it", async () => {
    await trashFiles(1);

    const result = await run(runTrashEmpty, true);

    expect(result).toEqual({
      ok: true,
      out: ["Deleted 1 item from the trash"],
      err: [],
      asked: ["This will permanently delete the (1) item in the trash. Continue?"],
    });
    expect(await listTrash(nest.path)).toEqual([]);
  });

  test("asks about all the items, then deletes them", async () => {
    await trashFiles(6);

    const result = await run(runTrashEmpty, true);

    expect(result).toEqual({
      ok: true,
      out: ["Deleted 6 items from the trash"],
      err: [],
      asked: ["This will permanently delete all (6) items in the trash. Continue?"],
    });
    expect(await listTrash(nest.path)).toEqual([]);
  });

  test("keeps an item trashed while the question waits", async () => {
    await trashFiles(2);
    const later = join(nest.path, "inbox/later.txt");
    await writeFile(later, "later\n");
    const out: string[] = [];

    const ok = await runTrashEmpty({
      cwd: nest.path,
      print: (line) => out.push(line),
      printError: () => undefined,
      interactive: true,
      confirm: async () => {
        await moveToTrash(nest.path, later, { authority: "local-cli" });
        return true;
      },
    });

    expect(ok).toBe(true);
    expect(out).toEqual(["Deleted 2 items from the trash"]);
    expect((await listTrash(nest.path)).map((row) => row.path)).toEqual(["inbox/later.txt"]);
  });

  test("No keeps the trash", async () => {
    await trashFiles(2);

    const result = await run(runTrashEmpty, false);

    expect(result).toMatchObject({ ok: true, out: [], err: [] });
    expect(await listTrash(nest.path)).toHaveLength(2);
  });

  test("with no terminal it deletes nothing and fails", async () => {
    await trashFiles(2);

    const result = await run(runTrashEmpty, "no-terminal");

    expect(result).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to empty trash: confirmation requires a terminal. Run `nido trash empty` in a terminal.",
      ],
      asked: [],
    });
    expect(await listTrash(nest.path)).toHaveLength(2);
  });
});

describe("nido trash empty -t", () => {
  const emptying = (show: "pages" | "projects") => (deps: Parameters<typeof runTrashEmpty>[0]) =>
    runTrashEmpty(deps, show);

  test("asks about and deletes only what that list's Trash shows", async () => {
    await trashFiles(1);
    await moveToTrash(nest.path, "areas/health", { authority: "local-cli" });
    await moveToTrash(nest.path, "projects/general-project", { authority: "local-cli" });

    const result = await run(emptying("pages"), true);

    expect(result).toEqual({
      ok: true,
      out: ["Deleted 2 items from the trash"],
      err: [],
      asked: ["This will permanently delete all (2) items under “Pages” in the trash. Continue?"],
    });
    expect((await listTrash(nest.path)).map((row) => row.name)).toEqual(["old-0.txt"]);
  });

  test("names the list when it has nothing, and keeps the flag in the command to run", async () => {
    await trashFiles(1);
    expect(await run(emptying("projects"), "no-terminal")).toEqual({
      ok: true,
      out: ["No Projects in the trash"],
      err: [],
      asked: [],
    });

    await moveToTrash(nest.path, "projects/general-project", { authority: "local-cli" });
    expect(await run(emptying("projects"), "no-terminal")).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to empty trash: confirmation requires a terminal. Run `nido trash empty -t project` in a terminal.",
      ],
      asked: [],
    });
    expect(await listTrash(nest.path)).toHaveLength(2);
  });
});

describe("with no terminal, as a child process", () => {
  const spawn = (...argv: string[]) =>
    spawnSync(process.execPath, [CLI, ...argv], {
      cwd: nest.path,
      env: { ...process.env, ...env, NO_COLOR: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });

  test("nido delete, delete --trashed and trash empty delete nothing and exit 1", async () => {
    await trashFiles(1);
    const trashed = join(nest.path, "inbox/old-0.txt");
    await writeFile(trashed, "back\n");

    const children = [
      spawn("delete", "inbox/boarding-pass.pdf"),
      spawn("delete", "--trashed", "inbox/old-0.txt"),
      spawn("trash", "empty"),
    ];

    expect(children.map((child) => [child.status, child.stdout, child.stderr])).toEqual([
      [
        1,
        "",
        "Unable to delete `inbox/boarding-pass.pdf`: confirmation requires a terminal. Run `nido delete inbox/boarding-pass.pdf` in a terminal.\n",
      ],
      [
        1,
        "",
        "Unable to delete `inbox/old-0.txt`: confirmation requires a terminal. Run `nido delete --trashed inbox/old-0.txt` in a terminal.\n",
      ],
      [
        1,
        "",
        "Unable to empty trash: confirmation requires a terminal. Run `nido trash empty` in a terminal.\n",
      ],
    ]);
    expect(await readdir(join(nest.path, "inbox"))).toContain("boarding-pass.pdf");
    expect(await listTrash(nest.path)).toHaveLength(1);
  });
});
