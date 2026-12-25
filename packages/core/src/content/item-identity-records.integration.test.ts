import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import { scanNestForCatalog } from "./catalog-scan.js";
import type { ItemIdentityKind } from "./catalog-types.js";
import {
  identityRecordsStamp,
  loadIdentityRecords,
  removeItemIdentityRecord,
  saveItemIdentityRecord,
} from "./item-identity-records.js";
import { createNidoPageDocument } from "./page-metadata.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-item-records-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const itemRecord = (path: string, kind: ItemIdentityKind) => ({
  schema: "nido.item-identity.v1" as const,
  id: createId(),
  kind,
  path,
  status: "active" as const,
});

/** A Nest of its own, for records in the old layout. */
async function emptyNest(): Promise<string> {
  const root = await mkdtemp(join(dir, "old-layout-"));
  await mkdir(join(root, ".nido", "content", "items"), { recursive: true });
  return root;
}

const writeRecord = (root: string, relativePath: string, record: object) =>
  writeFile(join(root, ".nido", "content", relativePath), `${JSON.stringify(record, null, 2)}\n`);

describe("item identity records", () => {
  test("keep every kind in .nido/content, one file per record", async () => {
    const file = itemRecord("resources/samples/notes.txt", "file");
    const link = itemRecord("resources/syntax-tour-link", "symlink");
    await saveItemIdentityRecord(nest.path, file);
    await saveItemIdentityRecord(nest.path, link);

    const saved = await readFile(join(nest.path, ".nido", "content", `${link.id}.json`), "utf8");
    expect(saved).toBe(`${JSON.stringify(link, null, 2)}\n`);
    expect(await loadIdentityRecords(nest.path)).toEqual(expect.arrayContaining([file, link]));
  });

  test("give the scan its IDs, a Page's record winning over the frontmatter", async () => {
    await writeFile(
      join(nest.path, "code/app/notes.md"),
      createNidoPageDocument(createId(), "Notes\n"),
    );
    const notes = itemRecord("code/app/notes.md", "page");
    const mismatched = itemRecord("resources/notes", "symlink");
    await saveItemIdentityRecord(nest.path, notes);
    await saveItemIdentityRecord(nest.path, mismatched);

    const { entries, findings } = await scanNestForCatalog(nest.path);
    const entry = (path: string) => entries.find((candidate) => candidate.path === path);
    expect(entry("code/app/notes.md")?.id).toBe(notes.id);
    const link = (await loadIdentityRecords(nest.path)).find(
      (record) => record.kind === "symlink" && record.path === "resources/syntax-tour-link",
    );
    expect(entry("resources/syntax-tour-link")?.id).toBe(link?.id);
    expect(entry("resources/notes")?.id).toBe(nest.pageIds["resources/notes"]);
    expect(findings).toContainEqual(
      expect.objectContaining({ code: "invalid-content-identity", path: "resources/notes" }),
    );
  });

  test("change their stamp with every record saved or removed", async () => {
    const stamps = [await identityRecordsStamp(nest.path)];
    const link = itemRecord("resources/another-link", "symlink");
    await saveItemIdentityRecord(nest.path, link);
    stamps.push(await identityRecordsStamp(nest.path));
    await removeItemIdentityRecord(nest.path, link.id);
    stamps.push(await identityRecordsStamp(nest.path));
    await saveItemIdentityRecord(nest.path, itemRecord("inbox/notes.log", "file"));
    stamps.push(await identityRecordsStamp(nest.path));
    expect(new Set(stamps).size).toBe(stamps.length);
  });

  test("change their stamp even when a write leaves the folder's time as it was", async () => {
    const content = join(nest.path, ".nido", "content");
    await saveItemIdentityRecord(nest.path, itemRecord("resources/first-link", "symlink"));
    const before = await identityRecordsStamp(nest.path);
    const { atime, mtime } = await stat(content);
    await saveItemIdentityRecord(nest.path, itemRecord("resources/second-link", "symlink"));
    // As on a file system whose times are too coarse to tell two quick writes apart.
    await utimes(content, atime, mtime);
    expect(await identityRecordsStamp(nest.path)).not.toBe(before);
  });
});

describe("item identity records in the old layout", () => {
  test("read in the new shape, by their folder and fields", async () => {
    const root = await emptyNest();
    const [file, folder, page, link, reference, broken, socket] = Array.from({ length: 7 }, () =>
      createId(),
    );
    await writeRecord(root, `${file}.json`, {
      schema: "nido.content.v1",
      id: file,
      kind: "file",
      path: "a.bin",
    });
    await writeRecord(root, `${folder}.json`, {
      schema: "nido.content.v1",
      id: folder,
      kind: "container",
      path: "box",
      status: "missing",
    });
    const old = (id: string, kind: string, path: string) =>
      writeRecord(root, `items/${id}.json`, { schema: "nido.item-identity.v1", id, kind, path });
    await old(page!, "markdown", "code/notes.md");
    await old(link!, "symlink", "link");
    await old(reference!, "reference", "a.nido-ref");
    await old(broken!, "invalid-reference", "b.nido-ref");
    await old(socket!, "unsupported", "socket");

    const expected = (id: string, kind: ItemIdentityKind, path: string, status = "active") => ({
      schema: "nido.item-identity.v1",
      id,
      kind,
      path,
      status,
    });
    expect(await loadIdentityRecords(root)).toEqual(
      expect.arrayContaining([
        expected(file!, "file", "a.bin"),
        expected(folder!, "container", "box", "missing"),
        expected(page!, "page", "code/notes.md"),
        expected(link!, "symlink", "link"),
        expected(reference!, "reference", "a.nido-ref"),
        expected(broken!, "reference", "b.nido-ref"),
        expected(socket!, "unsupported", "socket"),
      ]),
    );
    expect(await loadIdentityRecords(root)).toHaveLength(7);
  });

  test("give way to a record in .nido/content with the same ID", async () => {
    const root = await emptyNest();
    const id = createId();
    const record = itemRecord("link", "symlink");
    await writeRecord(root, `items/${id}.json`, { ...record, id, path: "old-link" });
    await saveItemIdentityRecord(root, { ...record, id });
    expect(await loadIdentityRecords(root)).toEqual([{ ...record, id }]);

    // Removing it removes both copies.
    await removeItemIdentityRecord(root, id);
    expect(await loadIdentityRecords(root)).toEqual([]);
  });

  test("never pass for a new record: an old kind in .nido/content fails to parse", async () => {
    const root = await emptyNest();
    const id = createId();
    await writeRecord(root, `${id}.json`, {
      schema: "nido.item-identity.v1",
      id,
      kind: "markdown",
      path: "notes.md",
      status: "active",
    });
    await expect(loadIdentityRecords(root)).rejects.toThrow();
  });

  test("change the stamp when one is changed by hand", async () => {
    const root = await emptyNest();
    const items = join(root, ".nido", "content", "items");
    const before = await identityRecordsStamp(root);
    const { atime, mtime } = await stat(items);
    await writeRecord(root, `items/${createId()}.json`, itemRecord("link", "symlink"));
    await utimes(items, atime, new Date(mtime.getTime() + 5000));
    expect(await identityRecordsStamp(root)).not.toBe(before);
  });
});
