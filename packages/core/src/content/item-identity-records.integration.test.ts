import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, relative } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { scanNestForCatalog } from "./catalog-scan.js";
import type { ItemIdentityKind } from "./catalog-types.js";
import { buildIdMap } from "./id-map.js";
import { ensureItemId } from "./item-identity.js";
import {
  identityRecordsStamp,
  isOldIdRecordsError,
  loadIdentityRecords,
  removeItemIdentityRecord,
  saveItemIdentityRecord,
} from "./item-identity-records.js";
import { findItemById } from "./item-lookup.js";
import { listItems } from "./listing.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { planContentTransfer } from "./transfer-plan.js";
import { restoreFromTrash } from "./trash-restore.js";
import { moveToTrash } from "./trash.js";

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

describe("Item ID records in the old layout", () => {
  const OLD = {
    file: {
      folder: "",
      schema: "nido.content.v1",
      kind: "file",
      path: "resources/samples/notes.txt",
    },
    // The symlink record has the same fields as a current record. Only its location in `items/`
    // identifies the old layout.
    link: {
      folder: "items",
      schema: "nido.item-identity.v1",
      kind: "symlink",
      path: "resources/syntax-tour-link",
    },
  };

  /**
   * Create a separate Home and move a file to the trash before adding an old ID record to the first
   * Nest. This lets the test try a restore.
   */
  async function oldNest(
    { folder, ...fields }: (typeof OLD)["file"],
    variant: "demo" | "full" = "demo",
  ) {
    const home = await buildSampleHome(await mkdtemp(join(dir, "old-")), { variant });
    const root = home.nests[0]!.path;
    await writeFile(join(root, "trashed.txt"), "Text\n");
    const { id: entryId } = await moveToTrash(root, "trashed.txt", { authority: "local-cli" });
    const record = { ...fields, id: createId(), status: "active" };
    await mkdir(join(root, ".nido", "content", folder), { recursive: true });
    await writeFile(
      join(root, ".nido", "content", folder, `${record.id}.json`),
      JSON.stringify(record),
    );
    return { home, root, record, entryId };
  }

  /**
   * Capture file contents and symbolic link targets by relative path so the test can detect changes
   * anywhere in the Nest.
   */
  async function everything(root: string): Promise<Record<string, string>> {
    const found: Record<string, string> = {};
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name);
      if (entry.isSymbolicLink()) found[relative(root, path)] = await readlink(path);
      if (entry.isFile()) found[relative(root, path)] = await readFile(path, "base64");
    }
    return found;
  }

  for (const [name, old] of Object.entries(OLD)) {
    test(`rejects operations that need an old ${name} record without changing the Nest`, async () => {
      const { root, record, entryId } = await oldNest(old);
      const before = await everything(root);
      const target = `code/${posix.basename(record.path)}`;
      for (const run of [
        () => loadIdentityRecords(root),
        () => refreshNestCatalog(root),
        () => listItems(root, "resources"),
        () => buildIdMap(root),
        () => ensureItemId(root, record.path),
        () => ensureItemId(root, "resources/notes"),
        () => moveToTrash(root, record.path, { authority: "local-cli" }),
        () => restoreFromTrash(root, entryId, { authority: "local-cli" }),
      ]) {
        const error = await run().then(
          () => null,
          (thrown: unknown) => thrown,
        );
        expect(isOldIdRecordsError(error)).toBe(true);
        expect(String(error)).not.toContain(root);
      }
      for (const operation of ["move", "copy"] as const) {
        const planned = await planContentTransfer(
          operation,
          root,
          "resources/samples/notes.txt",
          root,
          `${operation}-${posix.basename(target)}`,
        ).catch((error: unknown) => {
          expect(isOldIdRecordsError(error)).toBe(true);
          return null;
        });
        expect(planned?.status ?? "refused").not.toBe("ready");
      }
      expect(await everything(root)).toEqual(before);
    });
  }

  test("finds IDs in other Nests and reports the old layout when no Nest recognizes the ID", async () => {
    const { home, record } = await oldNest(OLD.link, "full");
    const [, other] = home.nests;
    const [path, id] = Object.entries(other!.pageIds)[0]!;
    expect(await findItemById(home.homePath, id)).toMatchObject({
      nestId: other!.id,
      summary: { path },
    });
    for (const unknown of [record.id, createId()]) {
      const error = await findItemById(home.homePath, unknown).catch((thrown: unknown) => thrown);
      expect(isOldIdRecordsError(error)).toBe(true);
    }
  });

  test("accepts an empty items folder and rejects the obsolete markdown kind in .nido/content", async () => {
    const root = await mkdtemp(join(dir, "no-old-records-"));
    await mkdir(join(root, ".nido", "content", "items"), { recursive: true });
    expect(await loadIdentityRecords(root)).toEqual([]);
    const record = { ...itemRecord("notes.md", "page"), kind: "markdown" };
    await writeFile(join(root, ".nido", "content", `${record.id}.json`), JSON.stringify(record));
    await expect(loadIdentityRecords(root)).rejects.toThrow();
  });
});
