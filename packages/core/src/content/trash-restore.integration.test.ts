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
import { writeGitRepository } from "../testing/git-repository.js";
import { readContentHistory } from "./catalog-state.js";
import { refreshNestCatalog } from "./catalog.js";
import { ensureItemId } from "./item-identity.js";
import { loadIdentityRecords } from "./item-identity-records.js";
import { ProtectedContentPathError } from "./mutation-safety.js";
import { restoredName } from "./page-edit/page-file-restore.js";
import { createNidoPageDocument, readNidoPageMetadata } from "./page-metadata.js";
import { listTrash, listTrashAt, moveToTrash } from "./trash.js";
import { restoreFromTrash, restoreFromTrashAt } from "./trash-restore.js";
import {
  TRASH_AUDIT_RELATIVE_DIR,
  TRASH_RELATIVE_DIR,
  type TrashFileSystem,
} from "./trash-state.js";
import { TrashAuditRecordSchema, TrashError } from "./trash-types.js";
import { transactionRelativePath } from "./transfer-state.js";
import { ContentInspectError } from "./types.js";

const git = promisify(execFile);

const NOTES_ID = "019a4b2e-0000-7000-8000-0000000000b1";
const ENTRY_ID = "019b0f3a-7c1e-7d42-9a6b-3f1c2d4e5f70";
const NOW = new Date("2026-12-10T09:14:03.120Z");
const LATER = new Date("2026-12-10T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-trash-restore-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, ".nido"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/2026"), { recursive: true });
  await mkdir(join(nest, "inbox/receipts/notes"), { recursive: true });
  await writeFile(join(nest, "inbox/budget.xlsx"), "budget");
  await writeFile(join(nest, "inbox/draft-letter"), "draft");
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

const byCli = { authority: "local-cli", now: () => NOW } as const;
const restoreByCli = { authority: "local-cli", now: () => LATER } as const;
const trashPath = (...parts: string[]) => join(nest, TRASH_RELATIVE_DIR, ...parts);
const auditPath = (id: string) => join(nest, TRASH_AUDIT_RELATIVE_DIR, `${id}.json`);
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const fileError = (code: string) => Object.assign(new Error(code), { code });
const withFs = (overrides: Partial<TrashFileSystem>): TrashFileSystem => ({
  ...nodeFileSystem,
  ...overrides,
});
/** Fails the rename out of the trash with `code`, and lets every other through. */
const failingRestoreRename = (code: string) =>
  withFs({
    rename: async (from, to) => {
      if (from.includes(`${sep}item${sep}`)) throw fileError(code);
      return nodeFileSystem.rename(from, to);
    },
  });
const listedIds = async () => (await listTrash(nest)).map((row) => row.id);
const readAudit = async (id: string) =>
  TrashAuditRecordSchema.parse(JSON.parse(await readFile(auditPath(id), "utf8")));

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

/** Writes an entry by hand, as something other than Nido could have left it. */
async function writeEntry(id: string, record: unknown, item?: { name: string; text: string }) {
  await mkdir(trashPath(id, "item"), { recursive: true });
  await writeFile(trashPath(id, "entry.json"), JSON.stringify(record));
  if (item) await writeFile(trashPath(id, "item", item.name), item.text);
}

function recordFor(path: string, name: string) {
  return {
    schema: "nido.trash-entry.v1",
    id: ENTRY_ID,
    path,
    name,
    kind: "file",
    role: null,
    chat: null,
    trashedAt: NOW.toISOString(),
    authority: "local-cli",
    ids: [],
    size: 1,
    items: null,
    pages: 0,
    projects: 0,
  };
}

describe("restoreFromTrash", () => {
  test("puts a file back by one rename, the same file system object, and removes the entry", async () => {
    const before = await stat(join(nest, "inbox/budget.xlsx"));
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    const result = await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(result).toEqual({
      entryId: entry.id,
      path: "inbox/budget.xlsx",
      beside: false,
      replaced: null,
    });
    const after = await stat(join(nest, "inbox/budget.xlsx"));
    expect(after.ino).toBe(before.ino);
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
    expect(await exists(trashPath(entry.id))).toBe(false);
    expect(await listTrash(nest)).toEqual([]);
  });

  test("puts a folder back whole, making the folders above it again", async () => {
    await mkdir(join(nest, "work/2026"), { recursive: true });
    await writeFile(join(nest, "work/2026/keep.txt"), "keep");
    const entry = await moveToTrash(nest, "inbox/receipts", byCli);
    await rm(join(nest, "inbox"), { recursive: true });

    await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(await readFile(join(nest, "inbox/receipts/scan.pdf"), "utf8")).toBe("scan!");
    expect(await readFile(join(nest, "inbox/receipts/2026/jan.pdf"), "utf8")).toBe("january");
    expect(await readFile(join(nest, "inbox/receipts/notes/page.md"), "utf8")).toBe(
      createNidoPageDocument(NOTES_ID, "# Notes\n"),
    );
  });

  test("refuses a taken name with no choice, changing nothing", async () => {
    const entry = await moveToTrash(nest, "inbox/draft-letter", byCli);
    await writeFile(join(nest, "inbox/draft-letter"), "another draft");

    const error = await trashError(restoreFromTrash(nest, entry.id, restoreByCli));

    expect(error.code).toBe("name-taken");
    expect(error.message).toBe(
      "Unable to restore `inbox/draft-letter`: “draft-letter” already exists in `inbox`.",
    );
    expect(error.place).toBe("inbox/draft-letter");
    expect(await readFile(join(nest, "inbox/draft-letter"), "utf8")).toBe("another draft");
    expect(await readFile(trashPath(entry.id, "item", "draft-letter"), "utf8")).toBe("draft");
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("names the Nest's top folder when the name taken is there", async () => {
    await writeFile(join(nest, "todo.txt"), "one");
    const entry = await moveToTrash(nest, "todo.txt", byCli);
    await writeFile(join(nest, "todo.txt"), "two");

    const error = await trashError(restoreFromTrash(nest, entry.id, restoreByCli));
    expect(error.message).toBe(
      "Unable to restore `todo.txt`: “todo.txt” already exists in the Nest's top folder.",
    );
  });

  test("with keep-both, comes back as “(restored)”, then “(restored 2)”", async () => {
    const first = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(join(nest, "inbox/budget.xlsx"), "two");
    const second = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(join(nest, "inbox/budget.xlsx"), "three");

    const one = await restoreFromTrash(nest, first.id, { ...restoreByCli, ifTaken: "keep-both" });
    const two = await restoreFromTrash(nest, second.id, { ...restoreByCli, ifTaken: "keep-both" });

    expect(one).toMatchObject({ path: "inbox/budget (restored).xlsx", beside: true });
    expect(two).toMatchObject({ path: "inbox/budget (restored 2).xlsx", beside: true });
    expect(await readFile(join(nest, "inbox/budget (restored).xlsx"), "utf8")).toBe("budget");
    expect(await readFile(join(nest, "inbox/budget (restored 2).xlsx"), "utf8")).toBe("two");
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("three");
  });

  test("puts the words before a file's extension and at the end of a folder's name", async () => {
    await writeFile(join(nest, "inbox/letter.md"), "# Letter\n");
    const cases = [
      ["inbox/receipts", "inbox/receipts (restored)"],
      ["inbox/receipts/notes", "inbox/receipts/notes (restored)"],
      ["inbox/letter.md", "inbox/letter (restored).md"],
      ["inbox/receipts/scan.pdf", "inbox/receipts/scan (restored).pdf"],
    ] as const;
    for (const [path, beside] of cases) {
      const entry = await moveToTrash(nest, path, byCli);
      await mkdir(join(nest, path), { recursive: true });
      const result = await restoreFromTrash(nest, entry.id, {
        ...restoreByCli,
        ifTaken: "keep-both",
      });
      expect(result.path).toBe(beside);
      // Back where it was, for the next case.
      await rm(join(nest, path), { recursive: true });
      await nodeFileSystem.rename(join(nest, beside), join(nest, path));
    }
  });

  test("answers `no-free-name` when every “(restored)” name is taken", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(join(nest, "inbox/budget.xlsx"), "taken");
    for (let attempt = 1; attempt <= 100; attempt++) {
      await writeFile(join(nest, restoredName("inbox/budget.xlsx", attempt, false)), "");
    }

    const error = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, ifTaken: "keep-both" }),
    );
    expect(error.code).toBe("no-free-name");
    expect(error.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: every “(restored)” name is taken.",
    );
    expect(error.refusal?.restoredPath).toBe("inbox/budget (restored).xlsx");
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("with replace, moves the item in its place to the trash first", async () => {
    const entry = await moveToTrash(nest, "inbox/draft-letter", byCli);
    await writeFile(join(nest, "inbox/draft-letter"), "another draft");

    const result = await restoreFromTrash(nest, entry.id, { ...restoreByCli, ifTaken: "replace" });

    expect(result.path).toBe("inbox/draft-letter");
    expect(result.beside).toBe(false);
    const replaced = result.replaced;
    if (!replaced) throw new Error("Expected the replaced entry");
    expect(replaced).toMatchObject({ path: "inbox/draft-letter", authority: "local-cli" });
    expect(await readFile(join(nest, "inbox/draft-letter"), "utf8")).toBe("draft");
    expect(await listedIds()).toEqual([replaced.id]);
    expect(await readFile(trashPath(replaced.id, "item", "draft-letter"), "utf8")).toBe(
      "another draft",
    );
    expect((await trashError(restoreFromTrash(nest, replaced.id, restoreByCli))).code).toBe(
      "name-taken",
    );
  });

  test("gives back a Page's own ID, and an ID kept only in Nido's records", async () => {
    await mkdir(join(nest, "code/app"), { recursive: true });
    await writeGitRepository(join(nest, "code/app"));
    await writeFile(join(nest, "code/app/README.md"), "# App\n");
    const { id: readmeId } = await ensureItemId(nest, "code/app/README.md");
    await refreshNestCatalog(nest);

    const notes = await moveToTrash(nest, "inbox/receipts", byCli);
    const readme = await moveToTrash(nest, "code/app/README.md", byCli);
    await writeFile(join(nest, "code/app/README.md"), "# Other\n");
    await restoreFromTrash(nest, notes.id, restoreByCli);
    await restoreFromTrash(nest, readme.id, { ...restoreByCli, ifTaken: "keep-both" });

    const page = await readFile(join(nest, "inbox/receipts/notes/page.md"), "utf8");
    expect(readNidoPageMetadata(page)?.id).toBe(NOTES_ID);
    expect(await loadIdentityRecords(nest)).toContainEqual(
      expect.objectContaining({
        id: readmeId,
        path: "code/app/README (restored).md",
        status: "active",
      }),
    );
    const events = await readContentHistory(nest, { path: "code/app/README (restored).md" });
    expect(events.at(-1)).toMatchObject({ type: "reappeared", id: readmeId });
  });

  test("gives a file its ID back at its own place, active in Nido's records", async () => {
    const { id } = await ensureItemId(nest, "inbox/budget.xlsx");
    await refreshNestCatalog(nest);
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(await loadIdentityRecords(nest)).toContainEqual(
      expect.objectContaining({ id, path: "inbox/budget.xlsx", status: "active" }),
    );
    const events = await readContentHistory(nest, { path: "inbox/budget.xlsx" });
    expect(events.at(-1)).toMatchObject({ type: "reappeared", id });
  });

  test("ends the audit record as restored, with who asked", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    await restoreFromTrash(nest, entry.id, { authority: "local-api", now: () => LATER });

    expect(await readAudit(entry.id)).toMatchObject({
      authority: "local-cli",
      outcome: "restored",
      endedAt: LATER.toISOString(),
      restoredTo: "inbox/budget.xlsx",
      endedAuthority: "local-api",
    });
  });

  test("preserves every field of an unfamiliar sender when restoring an item", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    const sender = { kind: "agent", chat: "c1" };
    const saved = JSON.parse(await readFile(auditPath(entry.id), "utf8"));
    await writeFile(auditPath(entry.id), JSON.stringify({ ...saved, sender }));

    await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(await readAudit(entry.id)).toMatchObject({ outcome: "restored", sender });
  });

  test("rebuilds a missing trash record with no original sender", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await rm(auditPath(entry.id));

    await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(await readAudit(entry.id)).toEqual({
      schema: "nido.trash-audit.v1",
      id: entry.id,
      principal: "local-owner",
      authority: "local-cli",
      sender: null,
      path: "inbox/budget.xlsx",
      kind: "file",
      size: 6,
      items: null,
      trashedAt: NOW.toISOString(),
      outcome: "restored",
      endedAt: LATER.toISOString(),
      restoredTo: "inbox/budget.xlsx",
      endedAuthority: "local-cli",
      endedSender: null,
      runner: null,
    });
  });

  test("reads an audit record written without `endedAuthority`", () => {
    const record = TrashAuditRecordSchema.parse({
      schema: "nido.trash-audit.v1",
      id: ENTRY_ID,
      principal: "local-owner",
      authority: "local-cli",
      path: "inbox/budget.xlsx",
      kind: "file",
      size: 6,
      items: null,
      trashedAt: NOW.toISOString(),
      outcome: "in-trash",
      endedAt: null,
      restoredTo: null,
    });
    expect(record.endedAuthority).toBeNull();
  });

  test("puts a damaged entry at the Nest's top under its name", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(trashPath(entry.id, "entry.json"), "{ not json");

    const result = await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(result.path).toBe("budget.xlsx");
    expect(await readFile(join(nest, "budget.xlsx"), "utf8")).toBe("budget");
  });

  test("takes a record whose name isn't its item's as damaged, in the list and on restore", async () => {
    await writeEntry(ENTRY_ID, recordFor("inbox/plans.txt", "plans.txt"), {
      name: "secret.txt",
      text: "s",
    });

    expect(await listTrash(nest)).toEqual([
      expect.objectContaining({ id: ENTRY_ID, name: "secret.txt", path: null, damaged: true }),
    ]);
    expect((await listTrashAt(nest, "secret.txt")).map((row) => row.id)).toEqual([ENTRY_ID]);
    const result = await restoreFromTrash(nest, ENTRY_ID, restoreByCli);
    expect(result.path).toBe("secret.txt");
    expect(await exists(join(nest, "inbox/plans.txt"))).toBe(false);
  });

  test("refuses a place a move is using with `busy`", async () => {
    const entry = await moveToTrash(nest, "inbox/receipts", byCli);
    const id = "019b0f3a-0000-7000-8000-000000000001";
    await mkdir(join(nest, ".nido/transactions/transfers"), { recursive: true });
    await writeFile(
      join(nest, transactionRelativePath(id)),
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
        sourcePath: "archive/receipts",
        targetRootPath: nest,
        targetPath: "inbox/receipts",
        nestRootPath: nest,
        snapshot: { kind: "directory", entries: [], digest: "x", totalBytes: 0 },
        createdTargetPaths: [],
        removedSourcePaths: [],
        pendingTargetPath: null,
        pendingSourcePath: null,
      }),
    );

    const error = await trashError(restoreFromTrash(nest, entry.id, restoreByCli));
    expect(error.code).toBe("busy");
    expect(error.message).toBe(
      "Unable to restore `inbox/receipts`: its original location is being used by another move or upload.",
    );
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("in a Nest under Git, leaves `git status` clean after trashing and restoring", async () => {
    await writeGitRepository(nest);
    const run = (...args: string[]) =>
      git("git", ["-c", "user.name=Nido", "-c", "user.email=nido@example.com", ...args], {
        cwd: nest,
      });
    await run("add", "inbox/budget.xlsx");
    await run("commit", "-q", "-m", "budget");

    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await restoreFromTrash(nest, entry.id, restoreByCli);

    const { stdout } = await run(
      "status",
      "--porcelain",
      "--untracked-files=all",
      "inbox/budget.xlsx",
    );
    expect(stdout).toBe("");
  });
});

describe("restoreFromTrash, wrong path types and symlinks", () => {
  test("refuses a trash folder that's a file with `trash-damaged`", async () => {
    await writeFile(join(nest, TRASH_RELATIVE_DIR), "");
    const error = await trashError(restoreFromTrash(nest, ENTRY_ID, restoreByCli));
    expect(error.code).toBe("trash-damaged");
    expect(error.message).toBe(
      "Unable to restore the item: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
    const at = await trashError(restoreFromTrashAt(nest, "inbox/budget.xlsx", restoreByCli));
    expect(at.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: this Nest's trash folder is damaged. To fix it, remove the file or link at `.nido/trash` in this Nest.",
    );
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
  });

  test("answers `not-in-trash` for an unknown entry, and one whose `item` is a file or a symlink", async () => {
    await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    const unknown = await trashError(restoreFromTrash(nest, ENTRY_ID, restoreByCli));
    expect(unknown.code).toBe("not-in-trash");
    expect(unknown.message).toBe("Unable to restore the item: not found in trash");

    await mkdir(trashPath(ENTRY_ID), { recursive: true });
    await writeFile(trashPath(ENTRY_ID, "entry.json"), JSON.stringify(recordFor("x.txt", "x.txt")));
    await writeFile(trashPath(ENTRY_ID, "item"), "");
    expect((await trashError(restoreFromTrash(nest, ENTRY_ID, restoreByCli))).code).toBe(
      "not-in-trash",
    );

    await rm(trashPath(ENTRY_ID, "item"));
    await mkdir(join(dir, "outside"));
    await writeFile(join(dir, "outside/x.txt"), "outside");
    await symlink(join(dir, "outside"), trashPath(ENTRY_ID, "item"));
    expect((await trashError(restoreFromTrash(nest, ENTRY_ID, restoreByCli))).code).toBe(
      "not-in-trash",
    );
    expect(await exists(join(nest, "x.txt"))).toBe(false);
  });

  test("answers `not-permitted` when a file has the name of the folder the item was in", async () => {
    const entry = await moveToTrash(nest, "inbox/receipts/scan.pdf", byCli);
    await rm(join(nest, "inbox/receipts"), { recursive: true });
    await writeFile(join(nest, "inbox/receipts"), "a file");

    const error = await trashError(restoreFromTrash(nest, entry.id, restoreByCli));
    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to restore `inbox/receipts/scan.pdf`: part of the path isn't a folder.",
    );
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("refuses a place under a symlink to a folder outside the Nest", async () => {
    const entry = await moveToTrash(nest, "inbox/receipts/scan.pdf", byCli);
    await rm(join(nest, "inbox/receipts"), { recursive: true });
    await mkdir(join(dir, "outside"));
    await symlink(join(dir, "outside"), join(nest, "inbox/receipts"));

    const error = await caught(restoreFromTrash(nest, entry.id, restoreByCli));
    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toHaveProperty(
      "message",
      "Unable to restore `inbox/receipts/scan.pdf`: a folder in the path is a symbolic link.",
    );
    expect(await readdir(join(dir, "outside"))).toEqual([]);
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("refuses a record edited to name a place outside the Nest or in `.nido`", async () => {
    await writeEntry(ENTRY_ID, recordFor("../x.txt", "x.txt"), { name: "x.txt", text: "x" });
    const outside = await caught(restoreFromTrash(nest, ENTRY_ID, restoreByCli));
    expect(outside).toBeInstanceOf(ContentInspectError);
    expect(outside).toHaveProperty(
      "message",
      "Unable to restore `../x.txt`: it's outside this Nest.",
    );
    expect(await exists(join(dir, "x.txt"))).toBe(false);

    await writeEntry(ENTRY_ID, recordFor(".nido/x.txt", "x.txt"));
    expect(await caught(restoreFromTrash(nest, ENTRY_ID, restoreByCli))).toBeInstanceOf(
      ProtectedContentPathError,
    );
    expect(await exists(join(nest, ".nido/x.txt"))).toBe(false);
    expect(await listedIds()).toEqual([ENTRY_ID]);
  });

  test("puts a trashed symlink back as a link, its target untouched", async () => {
    await symlink("budget.xlsx", join(nest, "inbox/budget-link"));
    const entry = await moveToTrash(nest, "inbox/budget-link", byCli);

    await restoreFromTrash(nest, entry.id, restoreByCli);

    expect(await readlink(join(nest, "inbox/budget-link"))).toBe("budget.xlsx");
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
  });
});

describe("restoreFromTrash, stops and stale state", () => {
  test("leaves the item and its entry as they were when the rename fails", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);

    const error = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: failingRestoreRename("EIO") }),
    );

    expect(error.code).toBe("failed");
    expect(error.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: the drive couldn't be read.",
    );
    expect(await listedIds()).toEqual([entry.id]);
    expect((await readAudit(entry.id)).outcome).toBe("in-trash");
    expect(await exists(join(nest, "inbox/budget.xlsx"))).toBe(false);
  });

  test("answers `not-permitted` when a folder above the place can't be read", async () => {
    const entry = await moveToTrash(nest, "inbox/receipts/scan.pdf", byCli);
    const locked = withFs({
      stat: async (path) => {
        if (path === join(nest, "inbox/receipts")) throw fileError("EACCES");
        return nodeFileSystem.stat(path);
      },
    });

    const error = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: locked }),
    );

    expect(error.code).toBe("not-permitted");
    expect(error.message).toBe(
      "Unable to restore `inbox/receipts/scan.pdf`: you don't have permission.",
    );
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("answers `other-drive` and `not-permitted` for the system's refusals", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    const other = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: failingRestoreRename("EXDEV") }),
    );
    expect(other.code).toBe("other-drive");
    expect(other.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: its original location is on another drive.",
    );
    const refused = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: failingRestoreRename("EACCES") }),
    );
    expect(refused.code).toBe("not-permitted");
    expect(refused.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: you don't have permission.",
    );
    const busy = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: failingRestoreRename("EBUSY") }),
    );
    expect(busy.code).toBe("not-permitted");
    expect(busy.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: it is being used by another app.",
    );
    const unmapped = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: failingRestoreRename("ENOSPC") }),
    );
    expect(unmapped.code).toBe("failed");
    expect(unmapped.message).toBe(
      "Unable to restore `inbox/budget.xlsx`: the file system returned `ENOSPC`.",
    );
    expect(unmapped.refusal).toEqual({
      action: "restore",
      path: "inbox/budget.xlsx",
      systemCode: "ENOSPC",
    });
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("after a stop after the rename, the item is back and the leftover goes an hour later", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    const stopped = withFs({
      removeFile: async () => {
        throw fileError("EIO");
      },
      removeDirectory: async () => {
        throw fileError("EIO");
      },
    });

    await restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: stopped });

    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("budget");
    expect(await exists(trashPath(entry.id, "entry.json"))).toBe(true);
    expect(await listTrash(nest)).toEqual([]);
    await moveToTrash(nest, "inbox/draft-letter", {
      ...byCli,
      now: () => new Date(NOW.getTime() + 2 * HOUR),
    });
    expect(await exists(trashPath(entry.id))).toBe(false);
  });

  test("with replace and a rename that fails, the other item is in the trash and restores", async () => {
    const entry = await moveToTrash(nest, "inbox/draft-letter", byCli);
    await writeFile(join(nest, "inbox/draft-letter"), "another draft");
    let restoring = false;
    const failing = withFs({
      rename: async (from, to) => {
        // The move to the trash goes through; the restore's own rename fails.
        if (restoring && from.includes(entry.id)) throw fileError("EIO");
        restoring = true;
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, ifTaken: "replace", fs: failing }),
    );

    // Check that the error reports the original path of the item sent to the trash.
    expect(error.replaced).toBe("inbox/draft-letter");
    expect(await exists(join(nest, "inbox/draft-letter"))).toBe(false);
    const other = (await listTrash(nest)).find((row) => row.id !== entry.id);
    if (!other) throw new Error("Expected the replaced item in the trash");
    await restoreFromTrash(nest, other.id, restoreByCli);
    expect(await readFile(join(nest, "inbox/draft-letter"), "utf8")).toBe("another draft");
    expect(await listedIds()).toEqual([entry.id]);
  });

  test("answers `not-in-trash` when the entry goes between the read and the rename", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    const vanishing = withFs({
      rename: async (from, to) => {
        await rm(trashPath(entry.id), { recursive: true });
        return nodeFileSystem.rename(from, to);
      },
    });

    const error = await trashError(
      restoreFromTrash(nest, entry.id, { ...restoreByCli, fs: vanishing }),
    );
    expect(error.code).toBe("not-in-trash");
  });

  test("after a first call answered `name-taken`, keep-both takes the next free name", async () => {
    const entry = await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(join(nest, "inbox/budget.xlsx"), "new");
    expect((await trashError(restoreFromTrash(nest, entry.id, restoreByCli))).code).toBe(
      "name-taken",
    );
    await writeFile(join(nest, "inbox/budget (restored).xlsx"), "also new");

    const result = await restoreFromTrash(nest, entry.id, {
      ...restoreByCli,
      ifTaken: "keep-both",
    });
    expect(result.path).toBe("inbox/budget (restored 2).xlsx");
  });
});

describe("restoreFromTrashAt", () => {
  test("restores the item trashed last from the path; the next meets `name-taken`", async () => {
    await moveToTrash(nest, "inbox/budget.xlsx", byCli);
    await writeFile(join(nest, "inbox/budget.xlsx"), "two");
    const later = await moveToTrash(nest, "inbox/budget.xlsx", {
      ...byCli,
      now: () => new Date(NOW.getTime() + 1000),
    });

    const result = await restoreFromTrashAt(nest, join(nest, "inbox/budget.xlsx"), restoreByCli);

    expect(result.entryId).toBe(later.id);
    expect(await readFile(join(nest, "inbox/budget.xlsx"), "utf8")).toBe("two");
    expect(
      (await trashError(restoreFromTrashAt(nest, "inbox/budget.xlsx", restoreByCli))).code,
    ).toBe("name-taken");
  });

  test("answers `not-in-trash` with the path, and `outside-root` for a path outside the Nest", async () => {
    const error = await trashError(restoreFromTrashAt(nest, "inbox/budget.xlsx", restoreByCli));
    expect(error.code).toBe("not-in-trash");
    expect(error.message).toBe("Unable to restore `inbox/budget.xlsx`: not found in trash");
    await moveToTrash(nest, "inbox/draft-letter", byCli);
    expect(
      (await trashError(restoreFromTrashAt(nest, "inbox/budget.xlsx", restoreByCli))).message,
    ).toBe("Unable to restore `inbox/budget.xlsx`: not found in trash");
    const outside = await caught(restoreFromTrashAt(nest, "../x", restoreByCli));
    expect(outside).toBeInstanceOf(ContentInspectError);
    expect(outside).toHaveProperty("message", "Unable to restore `../x`: it's outside this Nest.");
  });
});
