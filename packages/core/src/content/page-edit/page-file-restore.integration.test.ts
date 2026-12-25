import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshNestCatalog } from "../catalog.js";
import type { PageEdit } from "../content-contract.js";
import { mdastParser } from "../markdown/mdast-parser.js";
import { ProtectedContentPathError } from "../mutation-safety.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { writeGitRepository } from "../../testing/git-repository.js";
import { restoredName, restorePageFile, type PageRestoreRequest } from "./page-file-restore.js";
import { textRevision } from "./text-revision.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-page-restore-"));
  await mkdir(join(nest, ".nido"));
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const OPTIONS = { parser: mdastParser };

/** Top-level block `index` becomes a paragraph saying `value`. */
const retype = (index: number, value: string): PageEdit => ({
  parent: null,
  from: index,
  to: index + 1,
  blocks: [
    {
      kind: "new",
      data: { type: "paragraph", inline: [{ type: "text", value }] },
      continues: `b${index}`,
      children: [],
    },
  ],
});

const restore = (path: string, request: Partial<PageRestoreRequest> & { startText: string }) =>
  restorePageFile(nest, path, { startBom: false, edits: [], ...request }, OPTIONS);

const read = (path: string) => readFile(join(nest, path), "utf8");

/** Blocks Nido can't edit, and Windows line endings, around one paragraph. */
const LOCKED =
  "| a | b |\r\n| - | - |\r\n| 1 | 2 |\r\n\r\nEdit me.\r\n\r\n<div>html</div>\r\n\r\n" +
  ":::{note}\r\nA callout.\r\n:::\r\n";

describe("restorePageFile", () => {
  test("puts the text back byte for byte, locked blocks and line endings included", async () => {
    const outcome = await restore("notes/kept.md", { startText: LOCKED });
    expect(outcome).toEqual({
      status: "restored",
      path: "notes/kept.md",
      beside: false,
      text: LOCKED,
      revision: textRevision(LOCKED, false),
      change: { from: LOCKED.length, to: LOCKED.length, text: "" },
      retake: [],
    });
    expect(await read("notes/kept.md")).toBe(LOCKED);
  });

  test("with the edits made since, and the rest untouched", async () => {
    const outcome = await restore("kept.md", { startText: LOCKED, edits: [retype(1, "Edited.")] });
    const expected = LOCKED.replace("Edit me.", "Edited.");
    expect(outcome).toMatchObject({ status: "restored", text: expected });
    expect(await read("kept.md")).toBe(expected);
  });

  test("keeps a BOM", async () => {
    const outcome = await restore("bom.md", { startText: "one\n", startBom: true });
    expect(outcome).toMatchObject({ revision: textRevision("one\n", true) });
    const bytes = await readFile(join(nest, "bom.md"));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  test("makes the folders that went with it", async () => {
    const outcome = await restore("trip/days/monday.md", { startText: "Monday.\n" });
    expect(outcome).toMatchObject({ status: "restored", path: "trip/days/monday.md" });
    expect(await read("trip/days/monday.md")).toBe("Monday.\n");
  });

  test("a Page folder comes back with its page.md", async () => {
    const outcome = await restore("areas/trip", { startText: "# Trip\n" });
    expect(outcome).toMatchObject({ status: "restored", path: "areas/trip", beside: false });
    expect(await read("areas/trip/page.md")).toBe("# Trip\n");
  });

  test("never overwrites: a taken place gets the Page beside it, as (restored)", async () => {
    await writeFile(join(nest, "note.md"), "Another file.\n");
    const first = await restore("note.md", { startText: "Mine.\n" });
    expect(first).toMatchObject({ status: "restored", path: "note (restored).md", beside: true });
    const second = await restore("note.md", { startText: "Mine again.\n" });
    expect(second).toMatchObject({ path: "note (restored 2).md", beside: true });
    expect(await read("note.md")).toBe("Another file.\n");
    expect(await read("note (restored).md")).toBe("Mine.\n");
    expect(await read("note (restored 2).md")).toBe("Mine again.\n");

    // A Page folder's place is taken when its folder has a page.md by now.
    await mkdir(join(nest, "trip"));
    await writeFile(join(nest, "trip", "page.md"), "Another Page.\n");
    const folder = await restore("trip", { startText: "# Trip\n" });
    expect(folder).toMatchObject({ path: "trip (restored)", beside: true });
    expect(await read("trip/page.md")).toBe("Another Page.\n");
    expect(await read("trip (restored)/page.md")).toBe("# Trip\n");
  });

  test("a Page folder still there without its page.md gets it back, beside its pictures", async () => {
    await mkdir(join(nest, "trip"));
    await writeFile(join(nest, "trip", "map.png"), "picture");
    const text = "# Trip\n\n![map](map.png)\n";
    const outcome = await restore("trip", { startText: text });
    expect(outcome).toMatchObject({ status: "restored", path: "trip", beside: false });
    expect(await read("trip/page.md")).toBe(text);
    expect((await readdir(join(nest, "trip"))).toSorted()).toEqual(["map.png", "page.md"]);

    // Only the Page's own folder: a "(restored)" folder beside it counts as taken.
    await mkdir(join(nest, "notes"));
    await writeFile(join(nest, "notes", "page.md"), "Another Page.\n");
    await mkdir(join(nest, "notes (restored)"));
    const beside = await restore("notes", { startText: "# Notes\n" });
    expect(beside).toMatchObject({ path: "notes (restored 2)", beside: true });
    expect(await readdir(join(nest, "notes (restored)"))).toEqual([]);
  });

  // Windows makes a symlink only with a privilege the test may not have.
  test.skipIf(process.platform === "win32")(
    "never writes through a symlink at a Page folder's place",
    async () => {
      const outside = await mkdtemp(join(tmpdir(), "nido-page-restore-outside-"));
      try {
        await symlink(outside, join(nest, "trip"));
        const outcome = await restore("trip", { startText: "# Trip\n" });
        expect(outcome).toMatchObject({ path: "trip (restored)", beside: true });
        expect(await readdir(outside)).toEqual([]);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    },
  );

  test("answers not-permitted when a folder above is now a file", async () => {
    await writeFile(join(nest, "trip"), "A file.\n");
    expect(await restore("trip/monday.md", { startText: "x\n" })).toEqual({
      status: "not-permitted",
    });
    expect(await restore("trip/days/monday.md", { startText: "x\n" })).toEqual({
      status: "not-permitted",
    });
    expect(await read("trip")).toBe("A file.\n");
  });

  // Windows doesn't refuse a write in a folder by its mode, and root writes anywhere.
  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "answers not-permitted when a folder can't be written in, its own or one above",
    async () => {
      await mkdir(join(nest, "locked"));
      await chmod(join(nest, "locked"), 0o555);
      try {
        for (const path of ["locked/note.md", "locked/trip", "locked/days/monday.md"]) {
          expect(await restore(path, { startText: "x\n" }), path).toEqual({
            status: "not-permitted",
          });
        }
        expect(await readdir(join(nest, "locked"))).toEqual([]);
      } finally {
        await chmod(join(nest, "locked"), 0o755);
      }
    },
  );

  test("a Page folder whose page.md can't be written isn't left behind empty", async () => {
    const failing = {
      ...nodeFileSystem,
      writeTextExclusive: () =>
        Promise.reject(Object.assign(new Error("full"), { code: "ENOSPC" })),
    };
    await expect(
      restorePageFile(
        nest,
        "trip",
        { startText: "x\n", startBom: false, edits: [] },
        {
          ...OPTIONS,
          fs: failing,
        },
      ),
    ).rejects.toThrow("full");
    expect(await readdir(nest)).toEqual([".nido"]);
  });

  test("answers names-taken when its name and every name beside it are taken", async () => {
    await writeFile(join(nest, "note.md"), "");
    for (let attempt = 1; attempt <= 100; attempt++) {
      await writeFile(join(nest, restoredName("note.md", attempt)), "");
    }
    expect(await restore("note.md", { startText: "x\n" })).toEqual({ status: "names-taken" });
    expect(await readdir(nest)).toHaveLength(102);
  });

  test("names a restored copy before the extension of a file only", () => {
    expect(restoredName("a/note.md", 1)).toBe("a/note (restored).md");
    expect(restoredName("a/Note.MD", 3)).toBe("a/Note (restored 3).MD");
    expect(restoredName("a/trip", 2)).toBe("a/trip (restored 2)");
  });

  test("names each edit it refuses and writes nothing", async () => {
    const outcome = await restore("refused.md", {
      startText: "one\n",
      edits: [{ parent: "b7", from: 0, to: 0, blocks: [] }],
    });
    expect(outcome).toMatchObject({ status: "refused", refused: [{ edit: 0 }] });
    await expect(read("refused.md")).rejects.toThrow();
  });

  test("restores a file inside a Git repository, never inside its .git", async () => {
    await mkdir(join(nest, "code/app"), { recursive: true });
    await writeGitRepository(join(nest, "code/app"));
    const outcome = await restore("code/app/README.md", { startText: "# App\n" });
    expect(outcome).toMatchObject({ status: "restored", path: "code/app/README.md" });
    expect(await read("code/app/README.md")).toBe("# App\n");
    await expect(restore("code/app/.git/notes.md", { startText: "x\n" })).rejects.toBeInstanceOf(
      ProtectedContentPathError,
    );
  });

  test("the ID in the frontmatter comes back, and the catalog takes it as the same Page", async () => {
    const id = "019a0000-0000-7000-8000-0000000000aa";
    const text = `---\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n# Trip\n\nDay one.\n`;
    await mkdir(join(nest, "trip"));
    await writeFile(join(nest, "trip/page.md"), text);
    await refreshNestCatalog(nest, { source: "startup" });
    await rm(join(nest, "trip"), { recursive: true });
    const deleted = await refreshNestCatalog(nest, { source: "daemon" });
    expect(deleted.events).toEqual([expect.objectContaining({ type: "deleted", id })]);

    await restore("trip", { startText: text, edits: [retype(1, "Day one, edited.")] });
    const back = await refreshNestCatalog(nest, { source: "daemon" });
    expect(back.events).toEqual([
      expect.objectContaining({ type: "reappeared", id, path: "trip" }),
    ]);
    expect(back.findings).toEqual([]);
    expect(back.index.entries).toContainEqual(
      expect.objectContaining({ path: "trip", id, status: "present" }),
    );
  });
});
