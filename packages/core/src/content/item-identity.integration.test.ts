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
