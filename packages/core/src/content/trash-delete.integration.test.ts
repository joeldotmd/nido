import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { currentProcessIdentity } from "../filesystem/process-liveness.js";
import { tallyFolder } from "../filesystem/folder-tally.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { refreshNestCatalog } from "./catalog.js";
import { readContentHistory } from "./catalog-state.js";
import { DELETE_RECORDS_RELATIVE_DIR } from "./delete-record.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { ProtectedContentPathError } from "./mutation-safety.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { listTrash, moveToTrash } from "./trash.js";
import {
  deleteItem,
  deleteTrashedAt,
  deleteTrashEntry,
  describeDelete,
  describeTrashedDelete,
  describeTrashedDeleteAt,
  describeEmptyTrash,
  emptyTrash,
  type EmptyTrashOptions,
} from "./trash-delete.js";
import { restoreFromTrash } from "./trash-restore.js";
import {
  TRASH_AUDIT_RELATIVE_DIR,
  TRASH_RELATIVE_DIR,
  type TrashFileSystem,
} from "./trash-state.js";
import {
  DeleteRecordSchema,
  TrashAuditRecordSchema,
  TrashError,
  type DeleteRecord,
} from "./trash-types.js";
import { ContentInspectError } from "./types.js";
import { UPLOAD_JOURNALS_RELATIVE_DIR } from "./upload-journal.js";

const NOTES_ID = "019a4b2e-0000-7000-8000-0000000000a1";
const RECORD_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70";
const NOW = new Date("2026-12-10T18:02:10.000Z");
const TRASHED = new Date("2026-12-09T09:00:00.000Z");

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-trash-delete-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, ".nido"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/2026"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/notes"), { recursive: true });
  await mkdir(join(nest, "inbox/empty"), { recursive: true });
  await writeFile(join(nest, "inbox/budget.xlsx"), "budget");
  await writeFile(join(nest, "inbox/receipts/scan.pdf"), "scan!");
  await writeFile(join(nest, "inbox/receipts/2026/jan.pdf"), "january");
  await writeFile(
    join(nest, "inbox/receipts/notes/page.md"),
    createNidoPageDocument(NOTES_ID, "# Notes\n"),
  );
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const yes = { authority: "local-interactive", confirmed: true, now: () => NOW } as const;
const byApi = { authority: "local-api", confirmed: true, now: () => NOW } as const;
const trashPath = (...parts: string[]) => join(nest, TRASH_RELATIVE_DIR, ...parts);
const lockPath = (id: string) => trashPath(id, "deleting.json");
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const entryIds = async () =>
  (await readdir(trashPath()).catch(() => [])).filter((name) => name !== ".gitignore");
const fileError = (code: string) => Object.assign(new Error(code), { code });
const withFs = (overrides: Partial<TrashFileSystem>): TrashFileSystem => ({
  ...nodeFileSystem,
  ...overrides,
});
/** Empties the trash as a client does: counts it for the question, then deletes what it counted. */
const emptyCounted = async (options: Omit<EmptyTrashOptions, "entryIds">) => {
  const { entryIds } = await describeEmptyTrash(nest, { fs: options.fs, show: options.show });
  return emptyTrash(nest, { ...options, entryIds });
};
const trash = (path: string, at = TRASHED) =>
  moveToTrash(nest, path, { authority: "local-cli", now: () => at });
const audit = async (id: string) =>
  TrashAuditRecordSchema.parse(
    JSON.parse(await readFile(join(nest, TRASH_AUDIT_RELATIVE_DIR, `${id}.json`), "utf8")),
  );
const deleteRecords = async (): Promise<DeleteRecord[]> => {
  const folder = join(nest, DELETE_RECORDS_RELATIVE_DIR);
  const names = await readdir(folder).catch(() => []);
  return Promise.all(
    names.map(async (name) =>
      DeleteRecordSchema.parse(JSON.parse(await readFile(join(folder, name), "utf8"))),
    ),
  );
};

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("Expected a rejection");
}

async function trashError(promise: Promise<unknown>): Promise<TrashError> {
  const error = await caught(promise);
  if (!(error instanceof TrashError)) throw error;
  return error;
}

/** A file system that fails `remove` on a folder after removing part of what it holds. */
const removeStopsPartWay = (folder: string, code = "EACCES") =>
  withFs({
    remove: async (path) => {
      if (path === folder) {
        await rm(join(folder, "scan.pdf"));
        throw fileError(code);
      }
      return nodeFileSystem.remove(path);
    },
  });

describe("confirmation", () => {
  test("every delete refuses without a yes, reading and changing nothing", async () => {
    const entry = await trash("inbox/budget.xlsx");
    const reads: string[] = [];
    const watched = withFs({
      stat: async (path) => {
        reads.push(path);
        return nodeFileSystem.stat(path);
      },
    });
    for (const confirmed of [undefined, false]) {
      const options = { authority: "local-api", confirmed, fs: watched } as const;
      const calls = [
        deleteItem(nest, "inbox/receipts", options),
        deleteTrashEntry(nest, entry.id, options),
        deleteTrashedAt(nest, "inbox/budget.xlsx", options),
      ];
      for (const call of calls) {
        const error = await trashError(call);
        expect(error.code).toBe("not-confirmed");
        expect(error.message).toBe("Unable to delete the item: confirmation is required.");
      }
      const emptied = await trashError(emptyTrash(nest, { ...options, entryIds: [entry.id] }));
      expect(emptied.code).toBe("not-confirmed");
      expect(emptied.message).toBe("Unable to empty trash: confirmation is required.");
    }
    expect(reads).toEqual([]);
    expect(await exists(join(nest, "inbox/receipts"))).toBe(true);
    expect(await entryIds()).toEqual([entry.id]);
  });
});

describe("describeDelete", () => {
  test("counts every file and folder inside a folder at any depth, and 0 for an empty one", async () => {
    expect(await describeDelete(nest, "inbox/receipts")).toEqual({
      path: "inbox/receipts",
      name: "receipts",
      kind: "container",
      items: 5,
      versionHistory: null,
    });
    expect((await describeDelete(nest, "inbox/empty")).items).toBe(0);
    expect(await describeDelete(nest, "inbox/budget.xlsx")).toMatchObject({
      kind: "file",
      items: null,
    });
  });

  test("gives a Page that holds other items the kind `page` and a count", async () => {
    await writeFile(join(nest, "inbox/receipts/notes/draft.md"), "draft");
    expect(await describeDelete(nest, "inbox/receipts/notes")).toMatchObject({
      kind: "page",
      items: 2,
    });
  });

  test("says which version-history sentence applies", async () => {
    expect((await describeDelete(nest, "inbox/budget.xlsx")).versionHistory).toBeNull();

    await writeGitRepository(join(nest, "inbox/receipts"));
    expect((await describeDelete(nest, "inbox/receipts")).versionHistory).toBe("deleted-too");
    expect((await describeDelete(nest, "inbox/receipts/scan.pdf")).versionHistory).toBe("kept");
    expect((await describeDelete(nest, "inbox/budget.xlsx")).versionHistory).toBeNull();

    await writeGitRepository(nest);
    expect((await describeDelete(nest, "inbox/budget.xlsx")).versionHistory).toBe("kept");
    expect((await describeDelete(nest, "inbox/receipts")).versionHistory).toBe("deleted-too");
  });

  test("refuses what the delete refuses, changing nothing", async () => {
    expect((await trashError(describeDelete(nest, "."))).code).toBe("nest-top");
    expect((await trashError(describeDelete(nest, "inbox/gone.pdf"))).code).toBe("not-found");
    expect(await caught(describeDelete(nest, ".nido/catalog"))).toBeInstanceOf(
      ProtectedContentPathError,
    );
  });
});

describe("deleteItem", () => {
  test("deletes a file and answers its path, kind and count", async () => {
    expect(await deleteItem(nest, "inbox/budget.xlsx", yes)).toEqual({
      path: "inbox/budget.xlsx",
      kind: "file",
      items: null,
    });
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(false);
    expect(await entryIds()).toEqual([]);
  });

  test("deletes a folder whole, with what it holds, and a folder holding a repository", async () => {
    await writeGitRepository(join(nest, "inbox/receipts/2026"));
    const { items } = await describeDelete(nest, "inbox/receipts");
    expect(items).toBeGreaterThan(5);
    expect(await deleteItem(nest, "inbox/receipts", yes)).toEqual({
      path: "inbox/receipts",
      kind: "container",
      items,
    });
    expect(await exists(join(nest, "inbox/receipts"))).toBe(false);
  });

  test("writes a delete record with the fact only, never content or the names inside", async () => {
    const { id } = await ensureItemId(nest, "inbox/receipts");
    await refreshNestCatalog(nest);
    const { size } = await tallyFolder(join(nest, "inbox/receipts"));

    await deleteItem(nest, "inbox/receipts", { ...yes, idFactory: () => RECORD_ID });

    expect(await deleteRecords()).toEqual([
      {
        schema: "nido.delete-record.v1",
        id: RECORD_ID,
        principal: "local-owner",
        authority: "local-interactive",
        sender: null,
        path: "inbox/receipts",
        name: "receipts",
        kind: "container",
        itemId: id,
        size,
        items: 5,
        startedAt: NOW.toISOString(),
        outcome: "deleted",
        endedAt: NOW.toISOString(),
        runner: null,
      },
    ]);
    const text = await readFile(
      join(nest, DELETE_RECORDS_RELATIVE_DIR, `${RECORD_ID}.json`),
      "utf8",
    );
    for (const inside of ["scan", "jan", "notes", "Notes", "january"]) {
      expect(text).not.toContain(inside);
    }
  });

  test("records an item with no ID with a null `itemId`", async () => {
    await deleteItem(nest, "inbox/budget.xlsx", { ...yes, idFactory: () => RECORD_ID });
    expect((await deleteRecords())[0]).toMatchObject({ itemId: null, size: 6, items: null });
  });

  test("leaves the item as deleted in history, its ID record missing", async () => {
    const { id } = await ensureItemId(nest, "inbox/budget.xlsx");
    await refreshNestCatalog(nest);

    await deleteItem(nest, "inbox/budget.xlsx", yes);

    const events = await readContentHistory(nest, { path: "inbox/budget.xlsx" });
    expect(events.at(-1)).toMatchObject({ type: "deleted", id, source: "nido-operation" });
    expect(await loadIdentityRecords(nest)).toContainEqual(
      expect.objectContaining({ id, path: "inbox/budget.xlsx", status: "missing" }),
    );
  });

  test("refuses the Nest's top, deleting nothing", async () => {
    const error = await trashError(deleteItem(nest, ".", yes));
    expect(error.code).toBe("nest-top");
    expect(await exists(join(nest, ".nido"))).toBe(true);
    expect(await exists(join(nest, "inbox"))).toBe(true);
  });

  test("refuses paths in `.nido` or a `.git`, and outside the Nest", async () => {
    await writeGitRepository(join(nest, "code"));
    expect(await caught(deleteItem(nest, ".nido/catalog", yes))).toBeInstanceOf(
      ProtectedContentPathError,
    );
    expect(await caught(deleteItem(nest, "code/.git/HEAD", yes))).toBeInstanceOf(
      ProtectedContentPathError,
    );
    expect(await exists(join(nest, "code/.git/HEAD"))).toBe(true);

    const outside = await caught(deleteItem(nest, "../x", { ...yes, typedPath: "../x" }));
    expect(outside).toBeInstanceOf(ContentInspectError);
    expect(outside).toMatchObject({ message: "Unable to delete `../x`: it's outside this Nest." });
  });

  test("answers `not-found` for nothing at the path, and for a file where a folder should be", async () => {
    const gone = await trashError(deleteItem(nest, "inbox/gone.pdf", yes));
    expect(gone.code).toBe("not-found");
    expect(gone.message).toBe("Unable to delete `inbox/gone.pdf`: it was moved or deleted.");

    expect((await trashError(deleteItem(nest, "inbox/budget.xlsx/inside", yes))).code).toBe(
      "not-found",
    );
    expect(await deleteRecords()).toEqual([]);
  });

  test("refuses an item an upload is using with `busy`", async () => {
    await mkdir(join(nest, UPLOAD_JOURNALS_RELATIVE_DIR), { recursive: true });
    await writeFile(
      join(nest, UPLOAD_JOURNALS_RELATIVE_DIR, "019b0f3a-0000-7000-8000-000000000002.jsonl"),
      `${JSON.stringify({ kind: "staged", temp: "inbox/receipts/.x.nido-1.tmp", place: "inbox/receipts/new.pdf" })}\n`,
    );

    const error = await trashError(deleteItem(nest, "inbox/receipts", yes));
    expect(error.code).toBe("busy");
    expect(error.message).toBe(
      "Unable to delete `inbox/receipts`: it is being used by another move or upload.",
    );
    expect(await exists(join(nest, "inbox/receipts"))).toBe(true);
  });

  test("deletes a symlink as a link, leaving its target, for a file and a folder", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "keep");
    await symlink(join(outside, "keep.txt"), join(nest, "inbox/file-link"));
    await symlink(outside, join(nest, "inbox/folder-link"));

    await deleteItem(nest, "inbox/file-link", yes);
    await deleteItem(nest, "inbox/folder-link", yes);

    expect(await exists(join(nest, "inbox/file-link"))).toBe(false);
    expect(await exists(join(nest, "inbox/folder-link"))).toBe(false);
    expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("keep");
  });

  test("deletes a folder holding a link to a folder outside, leaving the outside folder", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "keep");
    await symlink(outside, join(nest, "inbox/receipts/linked"));

    await deleteItem(nest, "inbox/receipts", yes);

    expect(await exists(join(nest, "inbox/receipts"))).toBe(false);
    expect(await readFile(join(outside, "keep.txt"), "utf8")).toBe("keep");
  });

  test("refuses a path under a symlinked folder", async () => {
    await symlink(join(nest, "inbox/receipts"), join(nest, "inbox/link"));
    const error = await caught(deleteItem(nest, "inbox/link/scan.pdf", yes));
    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({
      message: "Unable to delete `inbox/link/scan.pdf`: a folder in the path is a symbolic link.",
    });
    expect(await exists(join(nest, "inbox/receipts/scan.pdf"))).toBe(true);
  });

  test("after a stop part of the way, leaves the rest, the record `interrupted`, and a second run finishes", async () => {
    const folder = join(nest, "inbox/receipts");
    const error = await trashError(
      deleteItem(nest, "inbox/receipts", {
        ...yes,
        fs: removeStopsPartWay(folder),
        idFactory: () => RECORD_ID,
      }),
    );

    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to finish deleting `inbox/receipts`: you don't have the necessary permissions. Some items may already have been deleted.",
    );
    expect(await exists(join(folder, "scan.pdf"))).toBe(false);
    expect(await exists(join(folder, "2026/jan.pdf"))).toBe(true);
    expect((await deleteRecords())[0]).toMatchObject({ outcome: "interrupted", endedAt: null });

    await deleteItem(nest, "inbox/receipts", { ...yes, idFactory: () => RECORD_ID });
    expect(await exists(folder)).toBe(false);
    expect((await deleteRecords())[0]).toMatchObject({ outcome: "deleted" });
  });

  test("a file that can't be removed is refused in the delete's words", async () => {
    const fs = withFs({
      remove: async () => {
        throw fileError("EBUSY");
      },
    });
    const error = await trashError(deleteItem(nest, "inbox/budget.xlsx", { ...yes, fs }));
    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to delete `inbox/budget.xlsx`: it is being used by another app.",
    );
    expect(error.refusal).toEqual({
      action: "delete",
      path: "inbox/budget.xlsx",
      systemCode: "EBUSY",
    });
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);
  });

  test("deletes even when its record can't be written, touching nothing else", async () => {
    await mkdir(join(nest, ".nido/audit"), { recursive: true });
    await writeFile(join(nest, DELETE_RECORDS_RELATIVE_DIR), "a file");

    await deleteItem(nest, "inbox/budget.xlsx", yes);

    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(false);
    expect(await readFile(join(nest, DELETE_RECORDS_RELATIVE_DIR), "utf8")).toBe("a file");
  });

  test("the item gone between the question and the delete answers `not-found`", async () => {
    await describeDelete(nest, "inbox/budget.xlsx");
    await rm(join(nest, "inbox/budget.xlsx"));
    expect((await trashError(deleteItem(nest, "inbox/budget.xlsx", yes))).code).toBe("not-found");
  });
});

describe("deleteTrashEntry", () => {
  test("deletes the entry, ends its audit record `deleted` with who asked, and leaves the rest", async () => {
    const entry = await trash("inbox/budget.xlsx");
    const other = await trash("inbox/receipts");

    expect(await deleteTrashEntry(nest, entry.id, yes)).toEqual({
      entryId: entry.id,
      path: "inbox/budget.xlsx",
      name: "budget.xlsx",
      kind: "file",
    });

    expect(await entryIds()).toEqual([other.id]);
    expect(await audit(entry.id)).toMatchObject({
      outcome: "deleted",
      endedAt: NOW.toISOString(),
      restoredTo: null,
      endedAuthority: "local-interactive",
    });
  });

  test("writes the audit record whole for an entry that had none", async () => {
    const entry = await trash("inbox/budget.xlsx");
    await rm(join(nest, TRASH_AUDIT_RELATIVE_DIR, `${entry.id}.json`));

    await deleteTrashEntry(nest, entry.id, byApi);

    expect(await audit(entry.id)).toMatchObject({
      path: "inbox/budget.xlsx",
      outcome: "deleted",
      endedAuthority: "local-api",
    });
  });

  test("answers `not-in-trash` for an unknown ID, a missing trash, and an entry whose `item` is a file", async () => {
    const missing = await trashError(deleteTrashEntry(nest, RECORD_ID, byApi));
    expect(missing.code).toBe("not-in-trash");
    expect(missing.message).toBe("Unable to delete the item: not found in trash");

    const entry = await trash("inbox/budget.xlsx");
    await rm(trashPath(entry.id, "item"), { recursive: true });
    await writeFile(trashPath(entry.id, "item"), "not a folder");
    expect((await trashError(deleteTrashEntry(nest, entry.id, byApi))).code).toBe("not-in-trash");
    expect(await listTrash(nest)).toEqual([]);
    expect(await trashError(deleteTrashEntry(nest, "../../inbox", byApi))).toMatchObject({
      code: "not-in-trash",
    });
    expect(await exists(join(nest, "inbox"))).toBe(true);
  });

  test("answers `trash-damaged` for a trash folder that's a file or a symlink, changing nothing", async () => {
    await writeFile(trashPath(), "not a folder");
    const file = await trashError(deleteTrashEntry(nest, RECORD_ID, byApi));
    expect(file.code).toBe("trash-damaged");
    expect(file.message).toBe(
      "Unable to delete the item: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );

    await rm(trashPath());
    const outside = join(dir, "outside");
    await mkdir(join(outside, RECORD_ID, "item"), { recursive: true });
    await writeFile(join(outside, RECORD_ID, "item", "keep.txt"), "keep");
    await symlink(outside, trashPath());
    expect((await trashError(deleteTrashEntry(nest, RECORD_ID, byApi))).code).toBe("trash-damaged");
    expect(await readFile(join(outside, RECORD_ID, "item", "keep.txt"), "utf8")).toBe("keep");
  });

  test("never removes through an entry folder that's a symlink", async () => {
    await trash("inbox/budget.xlsx");
    const outside = join(dir, "outside");
    await mkdir(join(outside, "item"), { recursive: true });
    await writeFile(join(outside, "item", "keep.txt"), "keep");
    await symlink(outside, trashPath(RECORD_ID));

    expect((await trashError(deleteTrashEntry(nest, RECORD_ID, byApi))).code).toBe("not-in-trash");
    expect(await readFile(join(outside, "item", "keep.txt"), "utf8")).toBe("keep");
  });

  test("deletes a damaged entry by its ID, and one whose record names another item", async () => {
    const damaged = await trash("inbox/budget.xlsx");
    await writeFile(trashPath(damaged.id, "entry.json"), "damaged");
    const mismatched = await trash("inbox/receipts");
    const record = JSON.parse(await readFile(trashPath(mismatched.id, "entry.json"), "utf8"));
    await writeFile(
      trashPath(mismatched.id, "entry.json"),
      JSON.stringify({ ...record, name: "other" }),
    );

    expect(await deleteTrashEntry(nest, damaged.id, byApi)).toMatchObject({
      path: "budget.xlsx",
      name: "budget.xlsx",
      kind: "file",
    });
    expect(await deleteTrashEntry(nest, mismatched.id, byApi)).toMatchObject({
      path: "receipts",
      kind: "container",
    });
    expect(await entryIds()).toEqual([]);
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(false);
  });

  test("a record naming `../x` removes only the entry, and its path isn't trusted", async () => {
    await writeFile(join(dir, "x"), "keep");
    const entry = await trash("inbox/budget.xlsx");
    const record = JSON.parse(await readFile(trashPath(entry.id, "entry.json"), "utf8"));
    await writeFile(
      trashPath(entry.id, "entry.json"),
      JSON.stringify({ ...record, path: "../budget.xlsx" }),
    );

    expect((await deleteTrashEntry(nest, entry.id, byApi)).path).toBe("budget.xlsx");
    expect(await readFile(join(dir, "x"), "utf8")).toBe("keep");
    expect(await entryIds()).toEqual([]);
  });

  test("after its process stops mid-delete, the item is put back: listed, restorable, and deletable again", async () => {
    // The state a delete leaves when its process is killed right after the claim.
    const stopped = async (path = "inbox/receipts", name = "receipts") => {
      const entry = await trash(path);
      const { pid } = Bun.spawnSync(["true"]);
      const claim = trashPath(entry.id, `deleting-${RECORD_ID}`);
      await writeFile(
        lockPath(entry.id),
        JSON.stringify({ pid, startedAt: null, claim: RECORD_ID }),
      );
      await mkdir(claim);
      await rename(trashPath(entry.id, "item", name), join(claim, name));
      if (name === "receipts") await rm(join(claim, name, "scan.pdf"), { force: true });
      return entry;
    };

    const first = await stopped();
    expect((await listTrash(nest)).map((row) => row.id)).toEqual([first.id]);
    await restoreFromTrash(nest, first.id, { authority: "local-cli" });
    expect(await exists(join(nest, "inbox/receipts/2026/jan.pdf"))).toBe(true);
    expect(await entryIds()).toEqual([]);

    const second = await stopped();
    expect(await deleteTrashEntry(nest, second.id, byApi)).toMatchObject({
      path: "inbox/receipts",
    });
    expect(await entryIds()).toEqual([]);

    await stopped("inbox/budget.xlsx", "budget.xlsx");
    expect((await describeEmptyTrash(nest)).items).toBe(1);
    expect(await emptyCounted(yes)).toEqual({ deleted: 1, stopped: null });
    expect(await entryIds()).toEqual([]);
  });

  test("a claim whose process still runs stays hidden: that delete is still removing it", async () => {
    const entry = await trash("inbox/receipts");
    const claim = trashPath(entry.id, `deleting-${RECORD_ID}`);
    const self = await currentProcessIdentity();
    await writeFile(lockPath(entry.id), JSON.stringify({ ...self, claim: RECORD_ID }));
    await mkdir(claim);
    await rename(trashPath(entry.id, "item", "receipts"), join(claim, "receipts"));

    expect(await listTrash(nest)).toEqual([]);
    expect(await exists(join(claim, "receipts", "scan.pdf"))).toBe(true);
    expect((await trashError(deleteTrashEntry(nest, entry.id, byApi))).code).toBe("not-in-trash");
  });

  test("a lock whose process stopped, with no claim, is taken over", async () => {
    const entry = await trash("inbox/budget.xlsx");
    const { pid } = Bun.spawnSync(["true"]);
    await writeFile(lockPath(entry.id), JSON.stringify({ pid, startedAt: null, claim: RECORD_ID }));

    expect(await deleteTrashEntry(nest, entry.id, byApi)).toMatchObject({
      path: "inbox/budget.xlsx",
    });
    expect(await entryIds()).toEqual([]);
  });

  test("a lock left empty or cut short is taken over, and a lock is never written partway", async () => {
    const empty = await trash("inbox/budget.xlsx");
    await writeFile(lockPath(empty.id), "");
    const cut = await trash("inbox/receipts");
    await writeFile(lockPath(cut.id), '{"pid":');

    // Just made, it may still be being written on a drive without hard links: it's left alone.
    expect(await emptyCounted(yes)).toEqual({ deleted: 0, stopped: null });
    expect(await entryIds()).toHaveLength(2);
    const old = new Date(Date.now() - 60_000);
    for (const id of [empty.id, cut.id]) await utimes(lockPath(id), old, old);

    expect(await emptyCounted(yes)).toEqual({ deleted: 2, stopped: null });
    expect(await entryIds()).toEqual([]);

    // A full disk fails the write after the file is made: no lock is left, and the entry stays.
    await writeFile(join(nest, "inbox/budget.xlsx"), "budget");
    const left = await trash("inbox/budget.xlsx", NOW);
    const fs = withFs({
      writeTextExclusive: async (path, content) => {
        await nodeFileSystem.writeTextExclusive(path, content.slice(0, 3));
        throw fileError("ENOSPC");
      },
    });
    expect((await trashError(deleteTrashEntry(nest, left.id, { ...byApi, fs }))).code).not.toBe(
      "not-in-trash",
    );
    expect(await readdir(trashPath(left.id))).not.toContain("deleting.json");
    expect(await deleteTrashEntry(nest, left.id, byApi)).toMatchObject({ entryId: left.id });
    expect(await entryIds()).toEqual([]);
  });

  test("on a drive without hard links, a delete makes its lock in place and still deletes", async () => {
    const one = await trash("inbox/budget.xlsx");
    await trash("inbox/receipts");
    const linked: string[] = [];
    const fs = withFs({
      linkExclusive: async (_from, to) => {
        linked.push(to);
        throw fileError("EPERM");
      },
    });

    expect(await deleteTrashEntry(nest, one.id, { ...byApi, fs })).toMatchObject({
      entryId: one.id,
    });
    expect(await emptyCounted({ ...yes, fs })).toEqual({ deleted: 1, stopped: null });
    expect(await entryIds()).toEqual([]);
    expect(linked).toHaveLength(2);
  });

  test("two empties at once count each entry once, even when a rename follows the item as on Windows", async () => {
    for (const name of ["a.txt", "b.txt"]) {
      await writeFile(join(nest, name), name);
      await trash(name);
    }
    await trash("inbox/receipts");
    // On Windows, a rename through a handle opened before another rename moves the item from
    // wherever that other rename put it.
    const fs = withFs({
      rename: async (from, to) => {
        const item = `${sep}item${sep}`;
        if (!from.includes(item)) return nodeFileSystem.rename(from, to);
        // Both calls reach their renames before either moves the item.
        await new Promise((done) => setTimeout(done, 20));
        if (await exists(from)) return nodeFileSystem.rename(from, to);
        const [folder = "", name = ""] = from.split(item);
        for (const claim of await readdir(folder).catch(() => [])) {
          const moved = join(folder, claim, name);
          if (claim.startsWith("deleting-") && (await exists(moved))) {
            return nodeFileSystem.rename(moved, to);
          }
        }
        return nodeFileSystem.rename(from, to);
      },
    });

    const [one, two] = await Promise.all([
      emptyCounted({ ...yes, fs }),
      emptyCounted({ ...yes, fs }),
    ]);

    expect(one.deleted + two.deleted).toBe(3);
    expect(await entryIds()).toEqual([]);
  });

  test("a claim under a running process's ID that started later, or with no record, is put back", async () => {
    const reused = await trash("inbox/receipts");
    const claim = trashPath(reused.id, `deleting-${RECORD_ID}`);
    const self = await currentProcessIdentity();
    const before = self.startedAt === null ? null : "2000-01-01T00:00:00.000Z";
    await writeFile(
      lockPath(reused.id),
      JSON.stringify({ pid: process.pid, startedAt: before, claim: RECORD_ID }),
    );
    await mkdir(claim);
    await rename(trashPath(reused.id, "item", "receipts"), join(claim, "receipts"));

    const unrecorded = await trash("inbox/budget.xlsx");
    const bare = trashPath(unrecorded.id, `deleting-${RECORD_ID}`);
    await mkdir(bare);
    await rename(trashPath(unrecorded.id, "item", "budget.xlsx"), join(bare, "budget.xlsx"));

    const listed = (await listTrash(nest)).map((row) => row.id).sort();
    const expected = (
      self.startedAt === null ? [unrecorded.id] : [reused.id, unrecorded.id]
    ).sort();
    expect(listed).toEqual(expected);
    expect(await exists(bare)).toBe(false);
  });

  test("after a stop while the item goes, it's still listed, restorable, and deletable again", async () => {
    const entry = await trash("inbox/receipts");
    const claimed = join(trashPath(entry.id), "deleting-");
    const fs = withFs({
      remove: async (path) => {
        if (path.startsWith(claimed)) {
          await rm(join(path, "receipts", "scan.pdf"));
          throw fileError("EPERM");
        }
        return nodeFileSystem.remove(path);
      },
    });

    const error = await trashError(deleteTrashEntry(nest, entry.id, { ...byApi, fs }));
    expect(error.message).toBe(
      "Unable to finish deleting `inbox/receipts`: you don't have the necessary permissions. Some items may already have been deleted.",
    );
    expect((await listTrash(nest)).map((row) => row.id)).toEqual([entry.id]);
    expect((await audit(entry.id)).outcome).toBe("interrupted");

    await restoreFromTrash(nest, entry.id, { authority: "local-cli" });
    expect(await exists(join(nest, "inbox/receipts/2026/jan.pdf"))).toBe(true);
    expect(await exists(join(nest, "inbox/receipts/scan.pdf"))).toBe(false);
    expect((await audit(entry.id)).outcome).toBe("restored");

    const again = await trash("inbox/receipts");
    await deleteTrashEntry(nest, again.id, byApi);
    expect(await entryIds()).toEqual([]);
  });

  test("a stop between the item and the entry folder leaves a leftover the list skips", async () => {
    const entry = await trash("inbox/budget.xlsx");
    const fs = withFs({
      remove: async (path) => {
        if (path === trashPath(entry.id)) throw fileError("EACCES");
        return nodeFileSystem.remove(path);
      },
    });

    await trashError(deleteTrashEntry(nest, entry.id, { ...byApi, fs }));

    expect(await listTrash(nest)).toEqual([]);
    expect(await exists(trashPath(entry.id, "entry.json"))).toBe(true);
    expect((await trashError(deleteTrashEntry(nest, entry.id, byApi))).code).toBe("not-in-trash");
    expect((await emptyCounted(byApi)).deleted).toBe(0);
    expect(await entryIds()).toEqual([]);
  });

  test("an entry gone between its read and its removal counts as done", async () => {
    const entry = await trash("inbox/budget.xlsx");
    const fs = withFs({
      rename: async (from, to) => {
        if (from === trashPath(entry.id, "item", "budget.xlsx"))
          await rm(trashPath(entry.id), { recursive: true });
        return nodeFileSystem.rename(from, to);
      },
    });
    expect(await deleteTrashEntry(nest, entry.id, { ...byApi, fs })).toMatchObject({
      entryId: entry.id,
    });
    expect(await entryIds()).toEqual([]);
  });

  test("two calls at once on one entry both settle, and it's deleted once", async () => {
    const entry = await trash("inbox/receipts");
    const results = await Promise.allSettled([
      deleteTrashEntry(nest, entry.id, byApi),
      deleteTrashEntry(nest, entry.id, byApi),
    ]);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(TrashError);
        expect(result.reason).toMatchObject({ code: "not-in-trash" });
      }
    }
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
    expect(await entryIds()).toEqual([]);
  });

  test("an entry with an ID: deleting it leaves the ID record as trashing left it", async () => {
    const { id } = await ensureItemId(nest, "inbox/budget.xlsx");
    await refreshNestCatalog(nest);
    const entry = await trash("inbox/budget.xlsx");
    const before = await loadIdentityRecords(nest);

    await deleteTrashEntry(nest, entry.id, byApi);

    expect(await loadIdentityRecords(nest)).toEqual(before);
    expect(before).toContainEqual(expect.objectContaining({ id, status: "missing" }));
  });
});

describe("describeTrashedDelete", () => {
  test("gives the record's path, kind and count, and the version history where it was", async () => {
    await writeGitRepository(nest);
    const entry = await trash("inbox/receipts");
    expect(await describeTrashedDelete(nest, entry.id)).toEqual({
      path: "inbox/receipts",
      name: "receipts",
      kind: "container",
      items: 5,
      versionHistory: "kept",
    });
  });

  test("says `deleted-too` for a folder that is a repository's top, and counts a damaged one", async () => {
    await writeGitRepository(join(nest, "inbox/receipts"));
    const entry = await trash("inbox/receipts");
    expect((await describeTrashedDelete(nest, entry.id)).versionHistory).toBe("deleted-too");

    await writeFile(trashPath(entry.id, "entry.json"), "damaged");
    expect(await describeTrashedDelete(nest, entry.id)).toMatchObject({
      path: null,
      name: "receipts",
      kind: "container",
      versionHistory: "deleted-too",
    });

    const file = await trash("inbox/budget.xlsx");
    await writeFile(trashPath(file.id, "entry.json"), "damaged");
    expect(await describeTrashedDelete(nest, file.id)).toMatchObject({
      path: null,
      items: null,
      versionHistory: null,
    });
  });
});

describe("deleteTrashedAt", () => {
  test("deletes the one trashed last of two from one path, leaving the other", async () => {
    const first = await trash("inbox/budget.xlsx", new Date("2026-12-09T10:00:00Z"));
    await writeFile(join(nest, "inbox/budget.xlsx"), "second");
    const second = await trash("inbox/budget.xlsx", new Date("2026-12-09T11:00:00Z"));

    expect((await describeTrashedDeleteAt(nest, "inbox/budget.xlsx")).entryId).toBe(second.id);
    expect((await deleteTrashedAt(nest, "inbox/budget.xlsx", yes)).entryId).toBe(second.id);
    expect(await entryIds()).toEqual([first.id]);
  });

  test("names the path when nothing in the trash came from it", async () => {
    const error = await trashError(deleteTrashedAt(nest, "inbox/budget.xlsx", yes));
    expect(error.code).toBe("not-in-trash");
    expect(error.message).toBe("Unable to delete `inbox/budget.xlsx`: not found in trash");
  });

  test("deletes a damaged entry by its name at the Nest's top", async () => {
    const entry = await trash("inbox/budget.xlsx");
    await writeFile(trashPath(entry.id, "entry.json"), "damaged");

    expect(await deleteTrashedAt(nest, "budget.xlsx", yes)).toMatchObject({ entryId: entry.id });
    expect(await entryIds()).toEqual([]);
  });

  test("names the path when the trash folder is damaged", async () => {
    await writeFile(trashPath(), "not a folder");
    expect((await trashError(deleteTrashedAt(nest, "inbox/budget.xlsx", yes))).message).toBe(
      "Unable to delete `inbox/budget.xlsx`: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
  });
});

describe("describeEmptyTrash", () => {
  test("counts the entries emptying would delete, damaged ones too, changing nothing", async () => {
    expect(await describeEmptyTrash(nest)).toEqual({ items: 0, entryIds: [] });

    const file = await trash("inbox/budget.xlsx");
    const damaged = await trash("inbox/receipts");
    await writeFile(trashPath(damaged.id, "entry.json"), "damaged");
    await mkdir(trashPath(RECORD_ID, "item"), { recursive: true });
    const counted = await describeEmptyTrash(nest);
    expect(counted.items).toBe(2);
    expect([...counted.entryIds].sort()).toEqual([file.id, damaged.id].sort());
    expect(await entryIds()).toHaveLength(3);

    const realClock = { authority: "local-interactive", confirmed: true } as const;
    expect((await emptyCounted(realClock)).deleted).toBe(2);
  });

  test("refuses a damaged trash folder with the emptying sentence", async () => {
    await writeFile(trashPath(), "not a folder");
    const error = await trashError(describeEmptyTrash(nest));
    expect(error.code).toBe("trash-damaged");
    expect(error.message).toBe(
      "Unable to empty trash: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
  });
});

describe("emptyTrash", () => {
  test("answers 0 with no trash folder, and refuses a damaged one", async () => {
    expect(await emptyTrash(nest, { ...yes, entryIds: [] })).toEqual({ deleted: 0, stopped: null });

    await writeFile(trashPath(), "not a folder");
    const error = await trashError(emptyTrash(nest, { ...yes, entryIds: [] }));
    expect(error.code).toBe("trash-damaged");
    expect(error.message).toBe(
      "Unable to empty trash: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
    expect(await readFile(trashPath(), "utf8")).toBe("not a folder");
  });

  test("deletes every entry, damaged ones too, and sweeps leftovers without counting them", async () => {
    const file = await trash("inbox/budget.xlsx");
    const damaged = await trash("inbox/receipts");
    await writeFile(trashPath(damaged.id, "entry.json"), "damaged");
    await mkdir(trashPath(RECORD_ID, "item"), { recursive: true });
    await writeFile(join(nest, "inbox/other.txt"), "other");
    const unusable = await trash("inbox/other.txt");
    await rm(trashPath(unusable.id, "item"), { recursive: true });
    await writeFile(trashPath(unusable.id, "item"), "not a folder");

    const realClock = { authority: "local-interactive", confirmed: true } as const;
    expect(await emptyCounted(realClock)).toEqual({ deleted: 2, stopped: null });
    expect(await entryIds()).toEqual([]);
    expect(await exists(trashPath(".gitignore"))).toBe(true);
    expect((await audit(file.id)).outcome).toBe("deleted");
  });

  test("keeps the deletion count when only the final cleanup misses its turn", async () => {
    await trash("inbox/budget.xlsx");
    let turns = 0;
    const inTurn = <T>(task: () => Promise<T>) => {
      turns += 1;
      return turns === 1 ? task() : Promise.reject(new Error("busy"));
    };
    expect(await emptyCounted({ ...yes, inTurn })).toEqual({ deleted: 1, stopped: null });
    expect(turns).toBe(2);
  });

  test("stops at the entry it can't delete, saying how far it got; a second run finishes", async () => {
    const at = (minute: number) => new Date(`2026-12-09T10:0${minute}:00Z`);
    await writeFile(join(nest, "a.txt"), "a");
    await writeFile(join(nest, "b.txt"), "b");
    await writeFile(join(nest, "c.txt"), "c");
    await writeFile(join(nest, "d.txt"), "d");
    const entries = [];
    for (const [index, name] of ["a.txt", "b.txt", "c.txt", "d.txt"].entries()) {
      entries.push(await trash(name, at(index)));
    }
    const third = join(trashPath(entries[2]!.id), "deleting-");
    const fs = withFs({
      remove: async (path) => {
        if (path.startsWith(third)) throw fileError("EACCES");
        return nodeFileSystem.remove(path);
      },
    });

    const result = await emptyCounted({ ...yes, fs });
    expect(result.deleted).toBe(2);
    expect(result.stopped?.code).toBe("not-permitted");
    expect(result.stopped?.message).toBe(
      "Unable to finish emptying trash: you don't have the necessary permissions. Deleted `2` items before stopping.",
    );
    expect(result.stopped?.refusal).toEqual({
      action: "empty",
      path: "c.txt",
      systemCode: "EACCES",
      deleted: 2,
    });
    expect((await entryIds()).sort()).toEqual([entries[2]!.id, entries[3]!.id].sort());

    expect(await emptyCounted(yes)).toEqual({ deleted: 2, stopped: null });
    expect(await entryIds()).toEqual([]);
  });

  test("two calls at once delete every entry once, and their counts add up", async () => {
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      await writeFile(join(nest, name), name);
      await trash(name);
    }
    await trash("inbox/receipts");

    const [one, two] = await Promise.all([emptyCounted(yes), emptyCounted(yes)]);

    expect(one.deleted + two.deleted).toBe(4);
    expect(await entryIds()).toEqual([]);
  });

  test("an entry's folder that stays while another call's lock file is in it still goes", async () => {
    const entry = await trash("inbox/receipts");
    const folder = trashPath(entry.id);
    const stray = join(folder, "deleting.json.nido-tmp-other");
    let held = false;
    let released = false;
    // Simulate Windows: a file another call still has open stays in the folder for 20ms after the
    // removal returns, however often it's removed.
    const fs = withFs({
      remove: async (path) => {
        await nodeFileSystem.remove(path);
        if (path !== folder || released) return;
        if (!held) setTimeout(() => (released = true), 20);
        held = true;
        await mkdir(folder);
        await writeFile(stray, "");
      },
    });

    expect(await emptyCounted({ ...yes, fs })).toEqual({ deleted: 1, stopped: null });
    expect(held).toBe(true);
    expect(await entryIds()).toEqual([]);
  });

  // Simulate Windows denying access just before another call finishes deleting the entry.
  test("skips an entry another call deletes and counts only the remaining item", async () => {
    const taken = await trash("inbox/budget.xlsx");
    await trash("inbox/receipts");
    const folder = trashPath(taken.id);
    let refusals = 0;
    const fs = withFs({
      writeTextExclusive: async (path, content) => {
        if (path.startsWith(folder) && refusals++ === 0) {
          setTimeout(() => void nodeFileSystem.remove(folder), 10);
          throw fileError("EPERM");
        }
        await nodeFileSystem.writeTextExclusive(path, content);
      },
    });

    expect(await emptyCounted({ ...yes, fs })).toEqual({ deleted: 1, stopped: null });
    expect(refusals).toBeGreaterThan(0);
    expect(await entryIds()).toEqual([]);
  });

  test.each(["EPERM", "EBUSY", "ENOTEMPTY"])(
    "counts the deletion once after retrying folder removal (%s)",
    async (code) => {
      const entry = await trash("inbox/receipts");
      let refusals = 0;
      const fs = withFs({
        remove: async (path) => {
          if (path === trashPath(entry.id) && refusals++ === 0) throw fileError(code);
          await nodeFileSystem.remove(path);
        },
      });

      expect(await emptyCounted({ ...yes, fs })).toEqual({ deleted: 1, stopped: null });
      expect(refusals).toBeGreaterThan(1);
      expect((await audit(entry.id)).outcome).toBe("deleted");
      expect(await entryIds()).toEqual([]);
    },
  );

  test("lists the remaining items when another call deletes an entry", async () => {
    const taken = await trash("inbox/budget.xlsx");
    const kept = await trash("inbox/receipts");
    const folder = trashPath(taken.id);
    let refusals = 0;
    const fs = withFs({
      stat: async (path) => {
        if (path === folder && refusals++ === 0) {
          await nodeFileSystem.remove(folder);
          throw fileError("EPERM");
        }
        return nodeFileSystem.stat(path);
      },
    });

    expect((await listTrash(nest, { fs })).map((row) => row.id)).toEqual([kept.id]);
  });

  test("an item trashed after the question counted stays in the trash", async () => {
    const counted = await trash("inbox/budget.xlsx");
    const { items, entryIds: confirmed } = await describeEmptyTrash(nest);
    expect(items).toBe(1);
    // Trashed from another window, the CLI or an agent while the question is open.
    const later = await trash("inbox/receipts");

    expect(await emptyTrash(nest, { ...yes, entryIds: confirmed })).toEqual({
      deleted: 1,
      stopped: null,
    });
    expect((await audit(counted.id)).outcome).toBe("deleted");
    expect((await listTrash(nest)).map((row) => row.id)).toEqual([later.id]);
    expect(await exists(trashPath(later.id, "item", "receipts", "scan.pdf"))).toBe(true);
  });

  test("an entry the question counted that's gone meanwhile isn't counted, and no other goes", async () => {
    const restored = await trash("inbox/budget.xlsx");
    const kept = await trash("inbox/receipts");
    const { entryIds: confirmed } = await describeEmptyTrash(nest, { show: "all" });
    await restoreFromTrash(nest, restored.id, { authority: "local-cli" });

    expect(await emptyTrash(nest, { ...yes, entryIds: [restored.id] })).toEqual({
      deleted: 0,
      stopped: null,
    });
    expect((await listTrash(nest)).map((row) => row.id)).toEqual([kept.id]);
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);

    expect(await emptyTrash(nest, { ...yes, entryIds: confirmed })).toEqual({
      deleted: 1,
      stopped: null,
    });
    expect(await listTrash(nest)).toEqual([]);
  });

  test("leaves a file outside the trash where it is", async () => {
    await trash("inbox/budget.xlsx");
    await emptyCounted(yes);
    expect(await exists(join(nest, "inbox/receipts/scan.pdf"))).toBe(true);
  });
  test("with a list, counts and deletes only what that list's Trash shows", async () => {
    const page = await trash("inbox/receipts/notes");
    const file = await trash("inbox/budget.xlsx");
    await mkdir(trashPath(RECORD_ID, "item"), { recursive: true });
    expect(await describeEmptyTrash(nest, { show: "pages" })).toEqual({
      items: 1,
      entryIds: [page.id],
    });
    expect(await describeEmptyTrash(nest, { show: "projects" })).toEqual({
      items: 0,
      entryIds: [],
    });

    expect(await emptyCounted({ ...yes, show: "pages" })).toEqual({
      deleted: 1,
      stopped: null,
    });
    expect((await audit(page.id)).outcome).toBe("deleted");
    // The file and a stopped move's leftovers belong to "All" only, so they stay.
    expect((await entryIds()).sort()).toEqual([file.id, RECORD_ID].sort());
    expect((await listTrash(nest)).map((row) => row.id)).toEqual([file.id]);
  });
});

describe("listTrash with a list", () => {
  test("lists what that list's Trash shows: a Page, and a folder with Pages inside", async () => {
    const page = await trash("inbox/receipts/notes", new Date("2026-12-09T09:00:00Z"));
    const file = await trash("inbox/budget.xlsx", new Date("2026-12-09T09:01:00Z"));
    await writeFile(
      join(nest, "inbox/receipts/notes.md"),
      createNidoPageDocument(RECORD_ID, "# Notes\n"),
    );
    await refreshNestCatalog(nest);
    const folder = await trash("inbox/receipts", new Date("2026-12-09T09:02:00Z"));

    expect((await listTrash(nest)).map((row) => row.id)).toEqual([folder.id, file.id, page.id]);
    expect((await listTrash(nest, { show: "pages" })).map((row) => row.id)).toEqual([
      folder.id,
      page.id,
    ]);
    expect(await listTrash(nest, { show: "projects" })).toEqual([]);
  });
});
