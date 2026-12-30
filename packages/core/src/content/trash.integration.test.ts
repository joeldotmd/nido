import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { promisify } from "node:util";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { tallyFolder } from "../filesystem/folder-tally.js";
import { writeGitRepository } from "../testing/git-repository.js";
import { refreshNestCatalog } from "./catalog.js";
import { readContentHistory } from "./catalog-state.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { listItems } from "./listing.js";
import { ProtectedContentPathError } from "./mutation-safety.js";
import { ContentInspectError } from "./types.js";
import { findItemsByName } from "./name-search.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { listTrash, moveToTrash } from "./trash.js";
import {
  TRASH_AUDIT_RELATIVE_DIR,
  TRASH_RELATIVE_DIR,
  type TrashFileSystem,
} from "./trash-state.js";
import {
  TrashAuditRecordSchema,
  TrashEntrySchema,
  TrashError,
  type TrashEntry,
} from "./trash-types.js";
import { transactionRelativePath } from "./transfer-state.js";
import { UPLOAD_JOURNALS_RELATIVE_DIR } from "./upload-journal.js";

const git = promisify(execFile);

const NOTES_ID = "019a4b2e-0000-7000-8000-0000000000a1";
const PLAN_ID = "019a4b2e-0000-7000-8000-0000000000a2";
const OLD_NOTES_ID = "019a4b2e-0000-7000-8000-0000000000a3";
const ENTRY_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f60";
const OTHER_ENTRY_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f61";
const NOW = new Date("2026-12-09T09:14:03.120Z");
const HOUR = 60 * 60 * 1000;

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-trash-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, ".nido"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/2026"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/notes"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/plan"), { recursive: true });
  await mkdir(join(nest, "archive"), { recursive: true });
  await writeFile(join(nest, "inbox/budget.xlsx"), "budget");
  await writeFile(join(nest, "inbox/receipts/scan.pdf"), "scan!");
  await writeFile(join(nest, "inbox/receipts/2026/jan.pdf"), "january");
  await writeFile(
    join(nest, "inbox/receipts/notes/page.md"),
    createNidoPageDocument(NOTES_ID, "# Notes\n"),
  );
  await writeFile(
    join(nest, "inbox/receipts/plan/page.md"),
    createNidoPageDocument(PLAN_ID, "# Plan\n", { role: "project" }),
  );
  await writeFile(
    join(nest, "archive/old-notes.md"),
    createNidoPageDocument(OLD_NOTES_ID, "# Old notes\n"),
  );
  await refreshNestCatalog(nest);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const byCli = { authority: "local-cli", now: () => NOW } as const;
const trashPath = (...parts: string[]) => join(nest, TRASH_RELATIVE_DIR, ...parts);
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
const ids = (...values: string[]) => {
  const queue = [...values];
  return () => queue.shift() ?? ENTRY_ID;
};

async function readEntry(id: string): Promise<TrashEntry> {
  return TrashEntrySchema.parse(JSON.parse(await readFile(trashPath(id, "entry.json"), "utf8")));
}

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

describe("moveToTrash", () => {
  test("moves a file by one rename and records it", async () => {
    const before = await stat(join(nest, "inbox/budget.xlsx"));
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", {
      ...byCli,
      idFactory: ids(ENTRY_ID),
    });

    expect(entry).toEqual({
      schema: "nido.trash-entry.v1",
      id: ENTRY_ID,
      path: "inbox/budget.xlsx",
      name: "budget.xlsx",
      kind: "file",
      role: null,
      chat: null,
      trashedAt: NOW.toISOString(),
      authority: "local-cli",
      ids: [],
      size: 6,
      items: null,
      pages: 0,
      projects: 0,
    });
    expect(await readEntry(ENTRY_ID)).toEqual(entry);
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(false);
    const after = await stat(trashPath(ENTRY_ID, "item", "budget.xlsx"));
    expect(after.ino).toBe(before.ino);
    expect(after.dev).toBe(before.dev);
    expect(await readFile(trashPath(".gitignore"), "utf8")).toBe("*\n");
  });

  test("moves a folder whole and counts what it holds", async () => {
    const pageBytes = async (path: string) => (await stat(join(nest, path))).size;
    const size =
      "scan!".length +
      "january".length +
      (await pageBytes("inbox/receipts/notes/page.md")) +
      (await pageBytes("inbox/receipts/plan/page.md"));

    const entry = await moveToTrash(nest, "inbox/receipts", byCli);

    expect(entry).toMatchObject({
      path: "inbox/receipts",
      name: "receipts",
      kind: "container",
      role: null,
      // 2026, jan.pdf, notes, notes/page.md, plan, plan/page.md, scan.pdf
      items: 7,
      pages: 2,
      projects: 1,
    });
    expect(entry.size).toBe(size);
    expect(entry.ids).toEqual(
      expect.arrayContaining([
        { id: NOTES_ID, kind: "page", path: "inbox/receipts/notes" },
        { id: PLAN_ID, kind: "page", path: "inbox/receipts/plan" },
      ]),
    );
    expect(entry.ids).toHaveLength(2);
    const item = trashPath(entry.id, "item", "receipts");
    expect(await readFile(join(item, "2026/jan.pdf"), "utf8")).toBe("january");
    expect(await readFile(join(item, "scan.pdf"), "utf8")).toBe("scan!");
    expect(await exists(join(item, "notes/page.md"))).toBe(true);
  });

  test("records a Page's ID and a Project's role", async () => {
    const page = await moveToTrash(nest, "archive/old-notes.md", byCli);
    expect(page).toMatchObject({
      kind: "page",
      role: null,
      ids: [{ id: OLD_NOTES_ID, kind: "page", path: "archive/old-notes.md" }],
      items: null,
    });

    const project = await moveToTrash(nest, "inbox/receipts/plan", byCli);
    expect(project).toMatchObject({
      kind: "page",
      role: "project",
      ids: [{ id: PLAN_ID, kind: "page", path: "inbox/receipts/plan" }],
      pages: 0,
      projects: 0,
    });
  });

  test("records an ID written into a Page after the catalog last read it", async () => {
    const id = "019a4b2e-0000-7000-8000-0000000000a4";
    // As opening a new Page does: its ID goes into its file, and the catalog learns it later.
    await writeFile(join(nest, "inbox/letter.md"), "# Letter\n");
    await refreshNestCatalog(nest);
    await writeFile(join(nest, "inbox/letter.md"), createNidoPageDocument(id, "# Letter\n"));

    const entry = await moveToTrash(nest, "inbox/letter.md", byCli);
    expect(entry.ids).toEqual([{ id, kind: "page", path: "inbox/letter.md" }]);
  });

  test("writes the audit record with the caller's authority", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", { authority: "local-api" });
    const record = TrashAuditRecordSchema.parse(
      JSON.parse(await readFile(join(nest, TRASH_AUDIT_RELATIVE_DIR, `${entry.id}.json`), "utf8")),
    );
    expect(record).toEqual({
      schema: "nido.trash-audit.v1",
      id: entry.id,
      principal: "local-owner",
      authority: "local-api",
      sender: null,
      path: "inbox/budget.xlsx",
      kind: "file",
      size: 6,
      items: null,
      trashedAt: entry.trashedAt,
      outcome: "in-trash",
      endedAt: null,
      restoredTo: null,
      endedAuthority: null,
      endedSender: null,
      runner: null,
    });
  });

  test("leaves the item as deleted in history, its ID record missing with the same ID", async () => {
    const { id } = await ensureItemId(nest, "inbox/budget.xlsx");
    await refreshNestCatalog(nest);

    await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    const events = await readContentHistory(nest, { path: "inbox/budget.xlsx" });
    expect(events.at(-1)).toMatchObject({ type: "deleted", id, source: "nido-operation" });
    expect(await loadIdentityRecords(nest)).toContainEqual(
      expect.objectContaining({ id, path: "inbox/budget.xlsx", status: "missing" }),
    );
  });

  test("refuses the Nest's top, and paths in `.nido` or a `.git`", async () => {
    const top = await trashError(moveToTrash(nest, ".", byCli));
    expect(top.code).toBe("nest-top");
    expect(top.message).toBe("Unable to move a Nest to trash. Delete the Nest instead.");

    await writeGitRepository(join(nest, "code"));
    expect(await caught(moveToTrash(nest, ".nido/catalog", byCli))).toBeInstanceOf(
      ProtectedContentPathError,
    );
    expect(await caught(moveToTrash(nest, "code/.git/HEAD", byCli))).toBeInstanceOf(
      ProtectedContentPathError,
    );
    expect(await exists(join(nest, "code/.git/HEAD"))).toBe(true);
  });

  test("moves a folder holding a Git repository whole, its `.git` unchanged", async () => {
    await writeGitRepository(join(nest, "inbox/receipts"));
    const head = await readFile(join(nest, "inbox/receipts/.git/HEAD"));

    const entry = await moveToTrash(nest, "inbox/receipts", byCli);

    const moved = trashPath(entry.id, "item", "receipts", ".git");
    expect((await readdir(moved)).sort()).toEqual(["HEAD", "objects", "refs"]);
    expect(await readFile(join(moved, "HEAD"))).toEqual(head);
  });

  test("refuses an item a move is using, and not one elsewhere", async () => {
    const id = "019b0f3a-0000-7000-8000-000000000001";
    const transaction = join(nest, transactionRelativePath(id));
    await mkdir(join(nest, ".nido/transactions/transfers"), { recursive: true });
    await writeFile(
      transaction,
      JSON.stringify({
        schema: "nido.transfer-transaction.v3",
        id,
        operation: "move",
        stage: "copying",
        authority: "local-cli",
        startedAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        runner: null,
        sourceRootPath: nest,
        sourcePath: "inbox/receipts",
        targetRootPath: nest,
        targetPath: "archive/receipts",
        nestRootPath: nest,
        snapshot: { kind: "directory", entries: [], digest: "x", totalBytes: 0 },
        createdTargetPaths: [],
        removedSourcePaths: [],
        pendingTargetPath: null,
        pendingSourcePath: null,
      }),
    );

    for (const path of ["inbox/receipts", "inbox/receipts/scan.pdf", "archive"]) {
      const error = await trashError(moveToTrash(nest, path, byCli));
      expect(error.code).toBe("busy");
      expect(error.message).toBe(
        `Unable to move \`${path}\` to trash: it is being used by another move or upload.`,
      );
      expect(await exists(join(nest, path))).toBe(true);
    }
    await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(false);
  });

  test("refuses a folder an upload is still putting items in", async () => {
    await mkdir(join(nest, UPLOAD_JOURNALS_RELATIVE_DIR), { recursive: true });
    await writeFile(
      join(nest, UPLOAD_JOURNALS_RELATIVE_DIR, "019b0f3a-0000-7000-8000-000000000002.jsonl"),
      `${JSON.stringify({ kind: "staged", temp: "inbox/receipts/.x.nido-1.tmp", place: "inbox/receipts/new.pdf" })}\n`,
    );

    expect(
      (await trashError(moveToTrash(nest, "inbox/receipts", { authority: "local-cli" }))).code,
    ).toBe("busy");
    await moveToTrash(nest, "inbox/budget.xlsx", { authority: "local-cli" });
  });

  test("keeps two items with the same name, trashed one after the other", async () => {
    const first = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(join(nest, "inbox/budget.xlsx"), "budget, again");
    const second = await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    expect(second.id).not.toBe(first.id);
    expect(await readFile(trashPath(first.id, "item", "budget.xlsx"), "utf8")).toBe("budget");
    expect(await readFile(trashPath(second.id, "item", "budget.xlsx"), "utf8")).toBe(
      "budget, again",
    );
  });

  test("takes a new ID when the entry's folder is already there", async () => {
    const first = await moveToTrash(nest, "inbox/budget.xlsx", {
      ...byCli,
      idFactory: ids(ENTRY_ID),
    });
    const second = await moveToTrash(nest, "archive/old-notes.md", {
      ...byCli,
      idFactory: ids(ENTRY_ID, OTHER_ENTRY_ID),
    });

    expect(second.id).toBe(OTHER_ENTRY_ID);
    expect(await readEntry(ENTRY_ID)).toEqual(first);
    expect(await readdir(trashPath(ENTRY_ID, "item"))).toEqual(["budget.xlsx"]);
  });

  test("leaves a `.gitignore` already in the trash as it is", async () => {
    await mkdir(trashPath(), { recursive: true });
    await writeFile(trashPath(".gitignore"), "# mine\n");

    await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    expect(await readFile(trashPath(".gitignore"), "utf8")).toBe("# mine\n");
  });

  test("refuses a trash folder that's a file, touching nothing", async () => {
    await writeFile(trashPath(), "not a folder");

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", byCli));

    expect(error.code).toBe("trash-damaged");
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
    expect(await readFile(trashPath(), "utf8")).toBe("not a folder");
  });

  test("refuses a trash folder that's a symlink, writing nothing at its target", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside);
    await symlink(outside, trashPath(), "dir");

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", byCli));

    expect(error.code).toBe("trash-damaged");
    expect(await readdir(outside)).toEqual([]);
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);
  });

  test("refuses a Nest with no `.nido` folder", async () => {
    await rm(join(nest, ".nido"), { recursive: true });

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", byCli));

    expect(error.code).toBe("no-nido-folder");
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: the Nest has no `.nido` folder.",
    );
  });

  test("moves a symlink as a link, leaving its target", async () => {
    await symlink(join(nest, "inbox/receipts"), join(nest, "inbox/shortcut"), "dir");

    const entry = await moveToTrash(nest, "inbox/shortcut", byCli);

    expect(entry.kind).toBe("symlink");
    const moved = trashPath(entry.id, "item", "shortcut");
    expect((await lstat(moved)).isSymbolicLink()).toBe(true);
    expect(await readlink(moved)).toBe(join(nest, "inbox/receipts"));
    expect(await readFile(join(nest, "inbox/receipts/scan.pdf"), "utf8")).toBe("scan!");
  });

  test("refuses an item reached through a symlinked folder with `outside-root`", async () => {
    await symlink(join(nest, "inbox"), join(nest, "linked"), "dir");

    const error = await caught(moveToTrash(nest, "linked/budget.xlsx", byCli));

    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({
      code: "outside-root",
      message:
        "Unable to move `linked/budget.xlsx` to trash: a folder in the path is a symbolic link.",
    });
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);
    expect(await entryIds()).toEqual([]);
  });

  test("refuses an item under a file with `outside-root`, saying part of the path isn't a folder", async () => {
    const error = await caught(moveToTrash(nest, "inbox/budget.xlsx/inside", byCli));

    expect(error).toMatchObject({
      code: "outside-root",
      message:
        "Unable to move `inbox/budget.xlsx/inside` to trash: part of the path isn't a folder.",
    });
  });

  test("refuses an item under a file when the system says it's not there, as Windows does", async () => {
    const fs = withFs({
      stat: async (path) =>
        path === join(nest, "inbox/budget.xlsx/inside") ? null : nodeFileSystem.stat(path),
    });

    const error = await caught(moveToTrash(nest, "inbox/budget.xlsx/inside", { ...byCli, fs }));

    expect(error).toMatchObject({
      code: "outside-root",
      message:
        "Unable to move `inbox/budget.xlsx/inside` to trash: part of the path isn't a folder.",
    });
  });

  test("names the Nest path when a folder above the item can't be read, given an absolute path", async () => {
    const fs = withFs({
      stat: async (path) => {
        if (path === join(nest, "inbox")) throw fileError("EACCES");
        return nodeFileSystem.stat(path);
      },
    });

    const error = await trashError(
      moveToTrash(nest, join(nest, "inbox/receipts/scan.pdf"), { ...byCli, fs }),
    );

    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to move `inbox/receipts/scan.pdf` to trash: you don't have the necessary permissions.",
    );
  });

  test("refuses an item in a Nest reached through a symlink with `outside-root`", async () => {
    await symlink(nest, join(dir, "nest-link"), "dir");

    const error = await caught(moveToTrash(join(dir, "nest-link"), "inbox/budget.xlsx", byCli));

    expect(error).toMatchObject({
      code: "outside-root",
      message:
        "Unable to move `inbox/budget.xlsx` to trash: the path to this Nest goes through a symbolic link.",
    });
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);
  });

  test("refuses a path outside the Nest with `outside-root`", async () => {
    await writeFile(join(dir, "outside.txt"), "outside");

    const error = await caught(moveToTrash(nest, "../outside.txt", byCli));

    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({
      code: "outside-root",
      message: "Unable to move `../outside.txt` to trash: it's outside this Nest.",
    });
    expect(await readFile(join(dir, "outside.txt"), "utf8")).toBe("outside");
  });

  test("counts a folder that's gone, while its size is read, as empty", async () => {
    expect(await tallyFolder(join(nest, "inbox/gone"))).toEqual({ items: 0, size: 0 });
  });

  test("answers `not-found` when nothing is at the path", async () => {
    const error = await trashError(moveToTrash(nest, "inbox/gone.pdf", byCli));
    expect(error.code).toBe("not-found");
    expect(error.message).toBe(
      "Unable to move `inbox/gone.pdf` to trash: it was moved or deleted.",
    );
  });

  test("answers `not-found`, leaving no entry, when the item goes just before the rename", async () => {
    const fs = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) await rm(from);
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs }));

    expect(error.code).toBe("not-found");
    expect(await entryIds()).toEqual([]);
  });

  test("answers `other-drive` for an item on another drive, leaving it and no entry", async () => {
    const fs = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) throw fileError("EXDEV");
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs }));

    expect(error.code).toBe("other-drive");
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: it's on another drive.",
    );
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
    expect(await entryIds()).toEqual([]);
  });

  test("answers `not-permitted` when the system refuses the rename", async () => {
    const fs = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) throw fileError("EACCES");
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs }));

    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: you don't have the necessary permissions.",
    );
    expect(error.refusal).toEqual({
      action: "trash",
      path: "inbox/budget.xlsx",
      systemCode: "EACCES",
    });
  });

  test("answers `not-permitted`, saying another app is using it, when the item is busy", async () => {
    const fs = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) throw fileError("EBUSY");
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs }));

    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: it is being used by another app.",
    );
    expect(error.refusal?.systemCode).toBe("EBUSY");
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);
  });

  test("names the code the file system returned when it has no plain reason", async () => {
    const fs = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) throw fileError("EROFS");
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs }));

    expect(error.code).toBe("failed");
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: the file system returned `EROFS`.",
    );
  });

  test("names the step that failed when the error has no code", async () => {
    const renameFails = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) throw new Error("no code");
        return nodeFileSystem.rename(from, to);
      },
    });
    const moved = await trashError(
      moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs: renameFails }),
    );
    expect(moved.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: Nido couldn't move it to trash.",
    );

    const entryFails = withFs({
      mkdirExclusive: async () => {
        throw new Error("no code");
      },
    });
    const prepared = await trashError(
      moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs: entryFails }),
    );
    expect(prepared.code).toBe("failed");
    expect(prepared.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: Nido couldn't prepare the trash folder.",
    );
    expect(prepared.refusal?.reason).toBe("trash-folder");
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(true);
  });

  test("after a stop before the rename, lists nothing and removes the leftover an hour later", async () => {
    // A stop: the rename never happens, and nothing cleans up after it.
    const stopped = withFs({
      rename: async (from, to) => {
        if (to.includes(`${sep}item${sep}`)) throw fileError("EIO");
        return nodeFileSystem.rename(from, to);
      },
      removeFile: async () => {
        throw fileError("EIO");
      },
      removeDirectory: async () => {
        throw fileError("EIO");
      },
    });
    const error = await trashError(
      moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs: stopped, idFactory: ids(ENTRY_ID) }),
    );
    expect(error.message).toBe(
      "Unable to move `inbox/budget.xlsx` to trash: the drive couldn't be read.",
    );

    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
    expect(await exists(trashPath(ENTRY_ID, "entry.json"))).toBe(true);
    expect(await listTrash(nest)).toEqual([]);

    // Within the hour, the leftover stays.
    await moveToTrash(nest, "archive/old-notes.md", {
      ...byCli,
      now: () => new Date(NOW.getTime() + HOUR / 2),
    });
    expect(await exists(trashPath(ENTRY_ID))).toBe(true);

    await moveToTrash(nest, "inbox/budget.xlsx", {
      ...byCli,
      now: () => new Date(NOW.getTime() + 2 * HOUR),
    });
    expect(await exists(trashPath(ENTRY_ID))).toBe(false);
  });

  test("after a stop after the rename, lists the entry with no audit record", async () => {
    const stopped = withFs({
      writeTextExclusive: async (path, content, mode) => {
        if (path.includes(join(".nido", "audit", "trash"))) throw fileError("EIO");
        return nodeFileSystem.writeTextExclusive(path, content, mode);
      },
    });

    const entry = await moveToTrash(nest, "inbox/budget.xlsx", { ...byCli, fs: stopped });

    expect((await listTrash(nest)).map((row) => row.id)).toEqual([entry.id]);
    expect(await exists(join(nest, TRASH_AUDIT_RELATIVE_DIR, `${entry.id}.json`))).toBe(false);
  });

  test("keeps the trash out of listings and name search", async () => {
    await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    const top = await listItems(nest, ".");
    expect(top.items.map((item) => item.path)).toEqual(["archive", "inbox"]);
    const found = await findItemsByName(nest, "budget");
    expect(found.items).toEqual([]);
  });

  test("in a Nest under Git, shows the file deleted and nothing in the trash", async () => {
    await writeGitRepository(nest);
    const run = (...args: string[]) =>
      git("git", ["-c", "user.name=Nido", "-c", "user.email=nido@example.com", ...args], {
        cwd: nest,
      });
    await run("add", "inbox/budget.xlsx");
    await run("commit", "-q", "-m", "budget");

    await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    const { stdout } = await run("status", "--porcelain", "--untracked-files=all");
    const lines = stdout.split("\n").filter(Boolean);
    expect(lines).toContain(" D inbox/budget.xlsx");
    expect(lines.filter((line) => line.includes(".nido/trash"))).toEqual([]);
  });
});

describe("listTrash", () => {
  test("is empty without a trash folder", async () => {
    expect(await listTrash(nest)).toEqual([]);
  });

  test("lists the newest first, without the `.gitignore`", async () => {
    await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await moveToTrash(nest, "inbox/receipts", {
      ...byCli,
      now: () => new Date(NOW.getTime() + 1000),
    });

    const rows = await listTrash(nest);

    expect(rows.map((row) => row.path)).toEqual(["inbox/receipts", "inbox/budget.xlsx"]);
    expect(rows[1]).toEqual({
      id: expect.any(String),
      name: "budget.xlsx",
      path: "inbox/budget.xlsx",
      kind: "file",
      role: null,
      chat: null,
      trashedAt: NOW.toISOString(),
      expiresAt: null,
      size: 6,
      items: null,
      pages: 0,
      projects: 0,
      damaged: false,
    });
  });

  test("lists an entry with no readable record as damaged", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(trashPath(entry.id, "entry.json"), "{ not json");

    expect(await listTrash(nest)).toEqual([
      {
        id: entry.id,
        name: "budget.xlsx",
        path: null,
        kind: "file",
        role: null,
        chat: null,
        trashedAt: null,
        expiresAt: null,
        size: 6,
        items: null,
        pages: 0,
        projects: 0,
        damaged: true,
      },
    ]);
  });

  test("skips an entry with no item, and one with a file or symlink in place of `item`", async () => {
    const kept = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    const empty = await moveToTrash(nest, "archive/old-notes.md", byCli);
    await rm(trashPath(empty.id, "item", "old-notes.md"));
    await mkdir(trashPath(ENTRY_ID));
    await writeFile(trashPath(ENTRY_ID, "item"), "a file");
    const outside = join(dir, "outside");
    await mkdir(join(outside, "secret.txt"), { recursive: true });
    await mkdir(trashPath(OTHER_ENTRY_ID));
    await symlink(outside, trashPath(OTHER_ENTRY_ID, "item"), "dir");

    expect((await listTrash(nest)).map((row) => row.id)).toEqual([kept.id]);
  });

  test("refuses a trash folder that's a file", async () => {
    await writeFile(trashPath(), "not a folder");
    const error = await trashError(listTrash(nest));
    expect(error.code).toBe("trash-damaged");
    expect(error.message).toBe(
      "Unable to list trash: this Nest's trash folder is damaged." +
        " To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
  });
});
