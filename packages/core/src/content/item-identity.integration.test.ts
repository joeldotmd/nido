import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildSampleHome, sequentialIdFactory, type SampleNest } from "../testing/sample-home.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { findItemsByName } from "./name-search.js";
import { HISTORY_RELATIVE_PATH, INDEX_RELATIVE_PATH } from "./catalog-state.js";
import type { EnsuredItemId } from "./content-contract.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { listItems } from "./listing.js";
import { createNidoPageDocument, readNidoPageMetadata } from "./page-metadata.js";
import { ContentInspectError, ItemIdentityError } from "./types.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-item-identity-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const at = (path: string) => join(nest.path, path);
const itemRecord = async (path: string) =>
  (await loadIdentityRecords(nest.path)).find((record) => record.path === path);

describe("giving an item an ID on first open", () => {
  test("writes a new ID into Markdown frontmatter, once", async () => {
    const first = await ensureItemId(nest.path, "inbox/quick-note.md");
    expect(first).toMatchObject({ created: true, store: "frontmatter" });
    const text = await readFile(at("inbox/quick-note.md"), "utf8");
    expect(readNidoPageMetadata(text)?.id).toBe(first.id);
    expect(text.endsWith("---\nA note without frontmatter.\n")).toBe(true);

    expect(await ensureItemId(nest.path, "inbox/quick-note.md")).toEqual({
      id: first.id,
      created: false,
      store: "frontmatter",
    });
    const page = await ensureItemId(nest.path, "resources/manual-page");
    const pageText = await readFile(at("resources/manual-page/page.md"), "utf8");
    expect(readNidoPageMetadata(pageText)?.id).toBe(page.id);
  });

  test("returns a Page's own frontmatter ID without writing", async () => {
    const before = (await stat(at("areas/notes/page.md"))).mtimeMs;
    expect(await ensureItemId(nest.path, "areas/notes")).toEqual({
      id: nest.pageIds["areas/notes"]!,
      created: false,
      store: "frontmatter",
    });
    expect((await stat(at("areas/notes/page.md"))).mtimeMs).toBe(before);
  });

  test("keeps Markdown IDs in records inside a repository below the Nest top", async () => {
    const readme = await readFile(at("code/app/README.md"), "utf8");
    const result = await ensureItemId(nest.path, "code/app/README.md");
    expect(result).toMatchObject({ created: true, store: "records" });
    expect(await readFile(at("code/app/README.md"), "utf8")).toBe(readme);
    expect(await itemRecord("code/app/README.md")).toMatchObject({
      id: result.id,
      kind: "page",
    });
    const listing = await listItems(nest.path, "code/app");
    expect(listing.items.find((item) => item.name === "README.md")?.id).toBe(result.id);

    // A frontmatter ID from another clone is recorded as it is.
    const cloneId = createId();
    await writeFile(at("code/app/notes.md"), createNidoPageDocument(cloneId, "Notes\n"));
    expect(await ensureItemId(nest.path, "code/app/notes.md")).toEqual({
      id: cloneId,
      created: false,
      store: "records",
    });

    // The same ID at a second path gets its own; the first path keeps its record.
    await writeFile(at("code/app/notes-copy.md"), createNidoPageDocument(cloneId, "Notes\n"));
    const second = await ensureItemId(nest.path, "code/app/notes-copy.md", {
      idMap: new Map([[cloneId, "code/app/notes-copy.md"]]),
    });
    expect(second.id).not.toBe(cloneId);
    expect(await itemRecord("code/app/notes.md")).toMatchObject({ id: cloneId });
  });

  test("keeps a Page folder's ID in a record when the folder is a repository", async () => {
    await mkdir(at("code/site"));
    await promisify(execFile)("git", ["init", "-q", at("code/site")]);
    await writeFile(at("code/site/page.md"), "# Site\n");
    const result = await ensureItemId(nest.path, "code/site");
    expect(result).toMatchObject({ created: true, store: "records" });
    expect(await readFile(at("code/site/page.md"), "utf8")).toBe("# Site\n");
  });

  test("uses the frontmatter when the Nest top itself is a repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-item-identity-repo-"));
    try {
      await mkdir(join(root, ".nido"));
      await promisify(execFile)("git", ["init", "-q", root]);
      await writeFile(join(root, "note.md"), "Body\n");
      const result = await ensureItemId(root, "note.md");
      expect(result.store).toBe("frontmatter");
      expect(readNidoPageMetadata(await readFile(join(root, "note.md"), "utf8"))?.id).toBe(
        result.id,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps a broken Markdown file untouched and its issue listed", async () => {
    const text = await readFile(at("resources/broken-metadata/page.md"), "utf8");
    const result = await ensureItemId(nest.path, "resources/broken-metadata");
    expect(result).toMatchObject({ created: true, store: "records" });
    expect(await readFile(at("resources/broken-metadata/page.md"), "utf8")).toBe(text);
    const listing = await listItems(nest.path, "resources");
    const broken = listing.items.find((item) => item.name === "broken-metadata");
    expect(broken?.id).toBe(result.id);
    expect(broken?.issues.map((issue) => issue.code)).toEqual(["invalid-page-metadata"]);
  });

  test("keeps a read-only Markdown file's ID in a record, and leaves the file as it is", async () => {
    const path = "inbox/read-only.md";
    await writeFile(at(path), "# Kept\n");
    await chmod(at(path), 0o444);
    // As root sees it: the system would let it write, so only the read-only mark can stop it.
    const result = await ensureItemId(nest.path, path, {
      fs: { ...nodeFileSystem, isWritable: async () => true },
    });
    expect(result).toMatchObject({ created: true, store: "records" });
    expect((await itemRecord(path))?.id).toBe(result.id);
    expect(await readFile(at(path), "utf8")).toBe("# Kept\n");
    expect((await stat(at(path))).mode & 0o222).toBe(0);
  });

  test("moves a recorded ID into a page's file only when asked and the file can be written", async () => {
    const path = "inbox/was-locked.md";
    await writeFile(at(path), "---\ntitle: Was locked # keep\n---\nText.\n");
    await chmod(at(path), 0o444);
    const { id } = await ensureItemId(nest.path, path);
    const inRecords: EnsuredItemId = { id, created: false, store: "records" };
    expect(await ensureItemId(nest.path, path, { moveIntoFile: true })).toEqual(inRecords);
    await chmod(at(path), 0o644);
    expect(await ensureItemId(nest.path, path)).toEqual(inRecords);

    const moved = await ensureItemId(nest.path, path, { moveIntoFile: true });
    expect(moved).toEqual({ id, created: false, store: "frontmatter" });
    const text = await readFile(at(path), "utf8");
    expect(readNidoPageMetadata(text)?.id).toBe(id);
    expect(text).toContain("title: Was locked # keep\n");
    expect(await itemRecord(path)).toBeUndefined();
    expect(await ensureItemId(nest.path, path)).toEqual(moved);

    const repository = "code/app/kept-in-records.md";
    await writeFile(at(repository), "Text.\n");
    const kept = await ensureItemId(nest.path, repository);
    expect(await ensureItemId(nest.path, repository, { moveIntoFile: true })).toEqual({
      ...kept,
      created: false,
    });
    expect(await readFile(at(repository), "utf8")).toBe("Text.\n");
  });

  test("keeps file and folder IDs in records too", async () => {
    const file = await ensureItemId(nest.path, "resources/samples/notes.txt");
    const folder = await ensureItemId(nest.path, "resources/samples");
    expect([file.store, folder.store]).toEqual(["records", "records"]);
    const records = await loadIdentityRecords(nest.path);
    expect(records.find((record) => record.id === file.id)).toMatchObject({ kind: "file" });
    expect(records.find((record) => record.id === folder.id)).toMatchObject({ kind: "container" });
    expect((await ensureItemId(nest.path, "resources/samples")).created).toBe(false);
  });

  test("saves a file's or folder's ID without refreshing the catalog, and lists find it", async () => {
    await refreshNestCatalog(nest.path, { source: "startup" });
    const catalogFiles = async () =>
      Promise.all(
        [INDEX_RELATIVE_PATH, HISTORY_RELATIVE_PATH].map((path) =>
          readFile(at(path), "utf8").catch(() => null),
        ),
      );
    const before = await catalogFiles();
    expect(before[0]).not.toBeNull();

    const file = await ensureItemId(nest.path, "inbox/notes.log");
    const folder = await ensureItemId(nest.path, "inbox");
    expect([file.created, folder.created]).toEqual([true, true]);
    expect(await catalogFiles()).toEqual(before);

    // The index doesn't have the IDs yet; the lists read them from the records.
    const found = await findItemsByName(nest.path, "notes.log");
    expect(found.items.find((item) => item.path === "inbox/notes.log")?.id).toBe(file.id);
    const listed = await listItems(nest.path, ".");
    expect(listed.items.find((item) => item.path === "inbox")?.id).toBe(folder.id);
  });

  test("keeps symlink and reference IDs in item records", async () => {
    const link = await ensureItemId(nest.path, "resources/syntax-tour-link");
    const reference = await ensureItemId(nest.path, "resources/health.nido-ref");
    expect(await itemRecord("resources/syntax-tour-link")).toMatchObject({
      id: link.id,
      kind: "symlink",
    });
    expect(await itemRecord("resources/health.nido-ref")).toMatchObject({
      id: reference.id,
      kind: "reference",
    });
    expect(await ensureItemId(nest.path, "resources/syntax-tour-link")).toEqual({
      id: link.id,
      created: false,
      store: "records",
    });
  });

  test("gives a copy that isn't its ID's owner a new ID", async () => {
    const original = nest.pageIds["resources/syntax-tour"]!;
    const idMap = new Map([[original, "resources/syntax-tour"]]);
    const before = await readFile(at("resources/syntax-tour-copy/page.md"), "utf8");
    const copy = await ensureItemId(nest.path, "resources/syntax-tour-copy", { idMap });
    expect(copy).toMatchObject({ created: true, store: "frontmatter" });
    const after = await readFile(at("resources/syntax-tour-copy/page.md"), "utf8");
    expect(after).toBe(before.replace(original, copy.id));
    expect(await ensureItemId(nest.path, "resources/syntax-tour", { idMap })).toMatchObject({
      id: original,
      created: false,
    });

    // Under the repository exception, the copy's record is replaced.
    const readme = (await itemRecord("code/app/README.md"))!;
    const moved = new Map([[readme.id, "code/other/README.md"]]);
    const replaced = await ensureItemId(nest.path, "code/app/README.md", { idMap: moved });
    expect(replaced).toMatchObject({ created: true, store: "records" });
    const records = await loadIdentityRecords(nest.path);
    expect(records.filter((record) => record.path === "code/app/README.md")).toEqual([
      expect.objectContaining({ id: replaced.id }),
    ]);
  });

  test("makes new IDs with the given factory", async () => {
    const idFactory = sequentialIdFactory();
    expect(await ensureItemId(nest.path, "inbox/tagged-note.md", { idFactory })).toMatchObject({
      id: "01900000-0000-7000-8000-000000000001",
      created: true,
    });
    expect(
      await ensureItemId(nest.path, "resources/samples/sample.csv", { idFactory }),
    ).toMatchObject({
      id: "01900000-0000-7000-8000-000000000002",
      created: true,
    });
    expect(await ensureItemId(nest.path, "code/app/src", { idFactory })).toMatchObject({
      id: "01900000-0000-7000-8000-000000000003",
      created: true,
    });
  });

  test("refuses the Nest top and anything inside .nido or .git", async () => {
    for (const path of [".", ".nido/nest.json", "code/app/.git/HEAD", "code/app/.git"]) {
      const error = await ensureItemId(nest.path, path).catch((caught) => caught);
      expect(error).toBeInstanceOf(ItemIdentityError);
      expect(error).toMatchObject({ code: "not-identifiable" });
    }
  });

  test("gives a sync tool's folder an ID in a record, like any folder", async () => {
    const result = await ensureItemId(nest.path, ".stfolder");
    expect(result).toMatchObject({ created: true, store: "records" });
    expect(await itemRecord(".stfolder")).toMatchObject({ id: result.id, kind: "container" });
  });

  test("writes the ID of Markdown in a sync tool's folder into its frontmatter", async () => {
    const path = ".stversions/plan~20261119-101010.md";
    await mkdir(at(".stversions"), { recursive: true });
    await writeFile(at(path), "# Plan\n");
    const result = await ensureItemId(nest.path, path);
    expect(result).toMatchObject({ created: true, store: "frontmatter" });
    const text = await readFile(at(path), "utf8");
    expect(readNidoPageMetadata(text)?.id).toBe(result.id);
    expect(text.endsWith("---\n# Plan\n")).toBe(true);
  });

  test("refuses a path outside the Nest", async () => {
    const error = await ensureItemId(nest.path, "../elsewhere.md").catch((caught) => caught);
    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({ code: "outside-root" });
  });
});

// Requests from separate processes, such as the CLI and the Web server, must agree on
// the ID stored for the item just as requests within one process do.
describe("concurrent requests for item IDs", () => {
  /** Pause the write at syncFile until the test calls `release`. */
  function heldWrite(name: string) {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const writing = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const fs = {
      ...nodeFileSystem,
      async syncFile(path: string) {
        if (path.includes(name)) {
          reached();
          await released;
        }
        await nodeFileSystem.syncFile(path);
      },
    };
    return { fs, release, writing };
  }

  const idIn = async (path: string) => readNidoPageMetadata(await readFile(at(path), "utf8"))?.id;

  test("reuses the first ID when a second request arrives during the write", async () => {
    const path = "inbox/same-time.md";
    await writeFile(at(path), "# Same time\n");
    const held = heldWrite("same-time.md");
    const first = ensureItemId(nest.path, path, { fs: held.fs });
    await held.writing;
    const second = ensureItemId(nest.path, path);
    // Give the second request time to reach the lock before releasing the first write.
    await Bun.sleep(100);
    held.release();
    const [one, two] = await Promise.all([first, second]);
    expect(two.id).toBe(one.id);
    expect(await idIn(path)).toBe(one.id);
    expect(one).toMatchObject({ created: true, store: "frontmatter" });
    expect(two).toMatchObject({ created: false, store: "frontmatter" });
  });

  test("returns one ID per Page for five simultaneous requests, for both files and folders", async () => {
    await writeFile(at("inbox/together.md"), "# Together\n");
    await mkdir(at("inbox/together-folder"));
    await writeFile(at("inbox/together-folder/page.md"), "# Together folder\n");
    for (const path of ["inbox/together.md", "inbox/together-folder"]) {
      const ids = await Promise.all(Array.from({ length: 5 }, () => ensureItemId(nest.path, path)));
      expect(new Set(ids.map((result) => result.id)).size).toBe(1);
      const file = path.endsWith(".md") ? path : `${path}/page.md`;
      expect(await idIn(file)).toBe(ids[0]!.id);
    }
  });

  test("returns the same recorded ID to all callers for a read-only Page or a plain file", async () => {
    const path = "inbox/together-read-only.md";
    await writeFile(at(path), "# Kept\n");
    await chmod(at(path), 0o444);
    const fs = { ...nodeFileSystem, isWritable: async () => true };
    const ids = await Promise.all(
      Array.from({ length: 5 }, () => ensureItemId(nest.path, path, { fs })),
    );
    expect(new Set(ids.map((result) => result.id)).size).toBe(1);
    const records = (await loadIdentityRecords(nest.path)).filter(
      (record) => record.path === path && record.status === "active",
    );
    expect(records.map((record) => record.id)).toEqual([ids[0]!.id]);
    await writeFile(at("inbox/together.txt"), "plain\n");
    const file = await Promise.all(
      Array.from({ length: 5 }, () => ensureItemId(nest.path, "inbox/together.txt")),
    );
    expect(new Set(file.map((result) => result.id)).size).toBe(1);
  });

  test("returns the ID stored in each Page to both processes", async () => {
    const paths = Array.from({ length: 6 }, (_, at) => `inbox/two-processes-${at}.md`);
    for (const path of paths) await writeFile(at(path), "# Two processes\n");
    const script = join(dir, "ensure-ids.ts");
    await writeFile(
      script,
      [
        `import { ensureItemId } from ${JSON.stringify(join(import.meta.dir, "item-identity.ts"))};`,
        "const [root, startAt, ...paths] = process.argv.slice(2);",
        "while (Date.now() < Number(startAt)) {}",
        "const ids = await Promise.all(paths.map((path) => ensureItemId(root, path)));",
        "console.log(JSON.stringify(ids.map((result) => result.id)));",
      ].join("\n"),
    );
    const startAt = Date.now() + 1500;
    const run = () =>
      promisify(execFile)(process.execPath, [script, nest.path, String(startAt), ...paths]).then(
        ({ stdout }): string[] => JSON.parse(stdout),
      );
    const [one, two] = await Promise.all([run(), run()]);
    expect(two).toEqual(one);
    for (const [index, path] of paths.entries()) expect(await idIn(path)).toBe(one[index]);
  });

  test("lets the next request assign the ID if the first write fails", async () => {
    const path = "inbox/first-fails.md";
    await writeFile(at(path), "# First fails\n");
    // The first call's write waits until the second call has started, then fails.
    const held = heldWrite("first-fails.md");
    const failing = {
      ...held.fs,
      async syncFile(file: string) {
        await held.fs.syncFile(file);
        if (file.includes("first-fails.md")) throw new Error("The disk said no");
      },
    };
    const first = ensureItemId(nest.path, path, { fs: failing });
    await held.writing;
    const second = ensureItemId(nest.path, path);
    await Bun.sleep(50);
    held.release();
    expect(
      await first.then(
        () => "fulfilled",
        () => "rejected",
      ),
    ).toBe("rejected");
    const { id } = await second;
    expect(await idIn(path)).toBe(id);
    expect((await ensureItemId(nest.path, path)).id).toBe(id);
  });

  test("assigns an ID to another Page while the first write is paused", async () => {
    await writeFile(at("inbox/held.md"), "# Held\n");
    await writeFile(at("inbox/free.md"), "# Free\n");
    const held = heldWrite("held.md");
    const first = ensureItemId(nest.path, "inbox/held.md", { fs: held.fs });
    await held.writing;
    const other = await ensureItemId(nest.path, "inbox/free.md");
    expect(await idIn("inbox/free.md")).toBe(other.id);
    held.release();
    const { id } = await first;
    expect(await idIn("inbox/held.md")).toBe(id);
  });
});
