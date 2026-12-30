import { basename, dirname, posix, relative, resolve, sep } from "node:path";
import { renameReplacing } from "../filesystem/atomic-write.js";
import { fileErrorCode } from "../filesystem/file-errors.js";
import { inspectPathChain, resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { assertWritable, hashFile } from "./transfer-filesystem.js";
import { snapshotDigestAt } from "./transfer-snapshot.js";
import type { ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import { isValidUuidv7 } from "../utils/id.js";
import { isPathInside } from "./transfer-path.js";
import {
  TransferProgressSchema,
  TransferSourceRecordSchema,
  TransferTransactionSchema,
  type TransferProgress,
  type TransferSourceRecord,
  type TransferTransaction,
} from "./transfer-types.js";

export type TransferAuditOutcome = "complete" | "interrupted" | "rolled-back";

export function transactionRelativePath(id: string): string {
  return posix.join(".nido", "transactions", "transfers", `${id}.json`);
}

/**
 * A transfer's steps since its record was last saved, one JSON line each. Saving the whole record
 * for every file made a big move's time grow with the square of its file count: the record holds
 * the snapshot of every entry, and was written several times per entry.
 */
export function progressRelativePath(id: string): string {
  return posix.join(".nido", "transactions", "transfers", `${id}.progress.jsonl`);
}

/** Where a recovery names its process while it works, so a second one doesn't start. */
export function recoveryLockRelativePath(id: string): string {
  return posix.join(".nido", "transactions", "transfers", `${id}.recovering`);
}

/** The IDs of the Nest's transfers that haven't finished: one record each, left open. */
export async function listTransferTransactionIds(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
): Promise<string[]> {
  const relativeFolder = posix.dirname(transactionRelativePath("x"));
  const folder = await assertManagedPathSafe(fs, nestRootPath, relativeFolder);
  const stat = await fs.stat(folder);
  if (!stat) return [];
  if (stat.kind !== "directory") {
    throw new Error(`Nido-managed transfer state is not a folder: "${folder}"`);
  }
  return (
    (await fs.readdir(folder))
      // Each progress log (`.progress.jsonl`) belongs to the record next to it, and a file not
      // named for a transfer ID, such as a stray editor file, isn't a transfer.
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length))
      .filter((id) => isValidUuidv7(id))
      .sort()
  );
}

export const TRANSFER_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "transfers");

export function auditRelativePath(id: string): string {
  return posix.join(TRANSFER_RECORDS_RELATIVE_DIR, `${id}.json`);
}

function tempRelativePath(relativeFilePath: string): string {
  return `${relativeFilePath}.tmp`;
}

async function assertManagedPathSafe(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  relativePath: string,
): Promise<string> {
  const resolved = resolvePathWithinRoot(nestRootPath, relativePath);
  const issue = await inspectPathChain(fs, resolved.rootPath, resolved.relativePath);
  if (issue) throw new Error(`Unsafe Nido-managed transfer state path: "${issue.path}"`);
  return resolved.absolutePath;
}

export async function assertManagedFileSafe(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  relativePath: string,
): Promise<string> {
  const path = await assertManagedPathSafe(fs, nestRootPath, relativePath);
  const stat = await fs.stat(path);
  if (stat && stat.kind !== "file") {
    throw new Error(`Nido-managed transfer state is not a regular file: "${path}"`);
  }
  return path;
}

async function ensureManagedParent(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  relativeFilePath: string,
): Promise<string> {
  const parentRelative = posix.dirname(relativeFilePath);
  const parentBefore = await inspectPathChain(fs, nestRootPath, parentRelative);
  if (parentBefore) {
    throw new Error(`Unsafe Nido-managed transfer state path: "${parentBefore.path}"`);
  }
  const absolute = resolvePathWithinRoot(nestRootPath, relativeFilePath).absolutePath;
  await fs.mkdir(dirname(absolute));
  const parentAfter = await inspectPathChain(fs, nestRootPath, parentRelative);
  if (parentAfter) {
    throw new Error(`Unsafe Nido-managed transfer state path: "${parentAfter.path}"`);
  }
  await assertWritable(fs, dirname(absolute), "Nido-managed transfer state directory");
  return absolute;
}

async function writeJsonAtomic(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  relativeFilePath: string,
  value: unknown,
): Promise<string> {
  const targetPath = await ensureManagedParent(fs, nestRootPath, relativeFilePath);
  const tempRelative = tempRelativePath(relativeFilePath);
  const tempPath = await ensureManagedParent(fs, nestRootPath, tempRelative);

  await assertManagedFileSafe(fs, nestRootPath, tempRelative);
  if (await fs.stat(tempPath)) await fs.removeFile(tempPath);
  await fs.writeTextExclusive(tempPath, JSON.stringify(value, null, 2));
  // On Windows, a reader such as the API showing a move's progress can hold the record open
  // for a moment, and the system refuses to replace it until the reader lets go.
  await renameReplacing(fs, tempPath, targetPath, {
    beforeRename: async () => {
      await assertManagedFileSafe(fs, nestRootPath, tempRelative);
      await assertManagedFileSafe(fs, nestRootPath, relativeFilePath);
    },
  });
  return targetPath;
}

async function removeTransferProgress(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
): Promise<void> {
  const path = await assertManagedFileSafe(fs, nestRootPath, progressRelativePath(id));
  if (await fs.stat(path)) await fs.removeFile(path);
}

/** Saves the whole record, which then holds every step the progress log held. */
export async function saveTransferTransaction(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  initial = false,
): Promise<string> {
  const relativePath = transactionRelativePath(tx.id);
  if (initial) {
    const existing = await fs.stat(
      resolvePathWithinRoot(tx.nestRootPath, relativePath).absolutePath,
    );
    if (existing) throw new Error(`Transfer transaction already exists for "${tx.id}"`);
  }
  const path = await writeJsonAtomic(fs, tx.nestRootPath, relativePath, {
    ...tx,
    schema: "nido.transfer-transaction.v5",
  });
  // A crash before this leaves steps that are in the record too. Replaying them changes nothing.
  await removeTransferProgress(fs, tx.nestRootPath, tx.id);
  return path;
}

/** Saves the whole record. For a change of stage; each entry's steps go to `recordTransferProgress`. */
export async function checkpointTransfer(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  now: () => string,
): Promise<void> {
  tx.updatedAt = now();
  await saveTransferTransaction(fs, tx);
}

function applyTransferProgress(tx: TransferTransaction, progress: TransferProgress): void {
  if (progress.createdTargetPath !== undefined)
    tx.createdTargetPaths.push(progress.createdTargetPath);
  if (progress.removedSourcePath !== undefined)
    tx.removedSourcePaths.push(progress.removedSourcePath);
  if (progress.pendingTargetPath !== undefined) tx.pendingTargetPath = progress.pendingTargetPath;
  if (progress.pendingSourcePath !== undefined) tx.pendingSourcePath = progress.pendingSourcePath;
  if (progress.pendingLinkFile !== undefined) tx.pendingLinkFile = progress.pendingLinkFile;
  if (progress.linkOutcome !== undefined) {
    const { editNestRootPath, editPath } = progress.linkOutcome;
    // After a crash between saving the record and clearing the log, the log repeats the record.
    // A file is known by where it's edited: a copied file and its original share their path.
    tx.linkOutcomes = tx.linkOutcomes.filter(
      (outcome) => outcome.editNestRootPath !== editNestRootPath || outcome.editPath !== editPath,
    );
    tx.linkOutcomes.push(progress.linkOutcome);
  }
}

/** Applies one step to `tx` and appends it to the progress log, without rewriting the record. */
export async function recordTransferProgress(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  progress: TransferProgress,
  now: () => string,
): Promise<void> {
  applyTransferProgress(tx, progress);
  tx.updatedAt = now();
  const path = await assertManagedFileSafe(fs, tx.nestRootPath, progressRelativePath(tx.id));
  await fs.appendText(path, `${JSON.stringify({ at: tx.updatedAt, ...progress })}\n`);
}

function parseProgress(line: string, path: string): TransferProgress & { at: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new Error(`Malformed transfer progress: "${path}"`);
  }
  const result = TransferProgressSchema.safeParse(parsed);
  if (!result.success) throw new Error(`Invalid transfer progress: ${result.error.message}`);
  return result.data;
}

type TransferProgressStep = TransferProgress & { at: string };

/** The steps in a transfer's progress log, without the last one when a crash cut it short. */
async function readTransferProgressSteps(
  fs: ExecutableTransferFileSystem,
  root: string,
  id: string,
): Promise<TransferProgressStep[]> {
  const path = await assertManagedFileSafe(fs, root, progressRelativePath(id));
  if (!(await fs.stat(path))) return [];
  const lines = (await fs.readText(path)).split("\n");
  // Each step ends with a line break, so this is "" unless a crash cut the last append short.
  // That step was never fully recorded, and the work after it never started.
  const last = lines.pop() ?? "";
  const steps = lines.map((line) => parseProgress(line, path));
  try {
    if (last) steps.push(parseProgress(last, path));
  } catch {
    // Cut short: leave it out.
  }
  return steps;
}

function replayTransferProgress(tx: TransferTransaction, steps: TransferProgressStep[]): void {
  for (const { at, ...progress } of steps) {
    applyTransferProgress(tx, progress);
    tx.updatedAt = at;
  }
  // After a crash between saving the record and clearing the log, the log repeats the record.
  tx.createdTargetPaths = [...new Set(tx.createdTargetPaths)];
  tx.removedSourcePaths = [...new Set(tx.removedSourcePaths)];
}

/** Keep the reason separate so clients can explain why the transfer record can’t be used. */
export class TransferRecordError extends Error {
  override name = "TransferRecordError";
  constructor(
    readonly reason: "incomplete" | "invalid" | "other-transfer",
    message: string,
  ) {
    super(message);
  }
}

function isJsonCutShort(raw: string): boolean {
  const closers: string[] = [];
  let inString = false;
  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at];
    if (inString) {
      if (char === "\\") at += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") closers.unshift("}");
    else if (char === "[") closers.unshift("]");
    else if ((char === "}" || char === "]") && closers.shift() !== char) return false;
  }
  if (closers.length === 0) return raw.trim() === "";
  const starts = inString
    ? [raw, raw.replace(/\\(u[\da-fA-F]{0,3})?$/, "")].map((text) => `${text}"`)
    : [raw, `${raw}0`, ..."true false null".split(" ").map((word) => finishWord(raw, word))];
  const ends = ["", ":0", "0", '"":0'];
  return starts.some((start) => ends.some((end) => isJson(start + end + closers.join(""))));
}

function finishWord(raw: string, word: string): string {
  const typed = /[a-z]+$/.exec(raw)?.[0] ?? "";
  return typed !== "" && word.startsWith(typed) ? raw + word.slice(typed.length) : raw;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

async function readTransferRecord(
  fs: ExecutableTransferFileSystem,
  root: string,
  id: string,
): Promise<TransferTransaction> {
  const path = await assertManagedFileSafe(fs, root, transactionRelativePath(id));
  const raw = await fs.readText(path);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const message = `Malformed transfer transaction: "${path}"`;
    // Check whether the record is empty or the JSON could continue. A closing brace may end a nested
    // object while the outer object is still open.
    if (isJsonCutShort(raw)) throw new TransferRecordError("incomplete", message);
    throw new Error(message);
  }
  const result = TransferTransactionSchema.safeParse(parsed);
  if (!result.success)
    throw new TransferRecordError(
      "invalid",
      `Invalid transfer transaction: ${result.error.message}`,
    );
  return result.data;
}

export async function loadTransferTransaction(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
): Promise<TransferTransaction> {
  const root = resolve(nestRootPath);
  const tx = await readTransferRecord(fs, root, id);
  replayTransferProgress(tx, await readTransferProgressSteps(fs, root, id));
  return tx;
}

// Windows refuses to open a file that's being deleted, with EPERM instead of ENOENT. The delete
// finishes within milliseconds, so there the read is retried up to 4 times, after these waits:
// 150ms in total. A file that still can't be read after that has a real permission problem. On
// other systems EPERM is always a real permission problem, so it's never retried.
const PROGRESS_READ_RETRY_WAITS_MS = [10, 20, 40, 80];

export type PeekTransferOptions = {
  /** Waits before a log read retry. Tests pass their own so they don't sleep. */
  wait?: (ms: number) => Promise<void>;
  /** The system the read runs on, which decides whether EPERM is retried. */
  platform?: NodeJS.Platform;
};

/** The log's steps, or none when a save clears it while it's being read. */
async function peekTransferProgressSteps(
  fs: ExecutableTransferFileSystem,
  root: string,
  id: string,
  { wait, platform }: Required<PeekTransferOptions>,
): Promise<TransferProgressStep[]> {
  const retryWaits = platform === "win32" ? PROGRESS_READ_RETRY_WAITS_MS : [];
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readTransferProgressSteps(fs, root, id);
    } catch (error) {
      const code = fileErrorCode(error);
      // A save cleared the log between its check and its read; the record now holds its steps.
      if (code === "ENOENT") return [];
      const waitMs = retryWaits[attempt];
      if (code !== "EPERM" || waitMs === undefined) throw error;
      await wait(waitMs);
    }
  }
}

/**
 * Reads a transfer that may still be running, changing nothing, or null when it has no record.
 * The log is read before the record: a save in between folds the log into the record and clears
 * it, and replaying those steps again changes nothing. Read the other way round, the save would
 * drop the steps from both reads, and the counts would go back.
 */
export async function peekTransferTransaction(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
  options: PeekTransferOptions = {},
): Promise<TransferTransaction | null> {
  const root = resolve(nestRootPath);
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const platform = options.platform ?? process.platform;
  const steps = await peekTransferProgressSteps(fs, root, id, { wait, platform });
  const record = await assertManagedFileSafe(fs, root, transactionRelativePath(id));
  if (!(await fs.stat(record))) return null;
  const tx = await readTransferRecord(fs, root, id).catch(async (error: unknown) => {
    // Finished between the check and the read.
    if (!(await fs.stat(record))) return null;
    throw error;
  });
  if (!tx) return null;
  replayTransferProgress(tx, steps);
  return tx;
}

export async function removeTransferTransaction(
  fs: ExecutableTransferFileSystem,
  nestRootPath: string,
  id: string,
): Promise<void> {
  const relativePath = transactionRelativePath(id);
  const path = await assertManagedFileSafe(fs, nestRootPath, relativePath);
  await assertWritable(fs, dirname(path), "Nido-managed transfer state directory");
  // The log first: a record left without it still holds every step up to its last save.
  await removeTransferProgress(fs, nestRootPath, id);
  await fs.removeFile(path);
}

function toDomainPath(path: string): string {
  return path.split(sep).join("/");
}

/**
 * Copies and moves within a Nest qualify for undo. A move from another Nest needs its source Nest
 * ID. Moves from outside all Nests never qualify.
 */
export function transferCanBeUndone(
  operation: TransferTransaction["operation"],
  source: ReturnType<typeof auditSource>,
): boolean {
  if (operation === "copy") return true;
  return source.scope === "nest" && (source.relation === "same" || source.nestId !== null);
}

/** Where a transfer's source was: a path in a Nest, or only the name of something outside them. */
export function auditSource(tx: TransferTransaction):
  | { scope: "nest"; relation: "same"; path: string }
  | {
      scope: "nest";
      relation: "other";
      nestId: string | null;
      nestName: string | null;
      path: string;
    }
  | { scope: "external"; name: string } {
  const sourceAbsolute = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
  if (tx.sourceNestRootPath) {
    const path = toDomainPath(relative(tx.sourceNestRootPath, sourceAbsolute)) || ".";
    return resolve(tx.sourceNestRootPath) === resolve(tx.nestRootPath)
      ? { scope: "nest", relation: "same", path }
      : {
          scope: "nest",
          relation: "other",
          nestId: tx.sourceNestId,
          nestName: tx.sourceNestName,
          path,
        };
  }
  if (isPathInside(tx.nestRootPath, sourceAbsolute)) {
    return {
      scope: "nest",
      relation: "same",
      path: toDomainPath(relative(tx.nestRootPath, sourceAbsolute)) || ".",
    };
  }
  return { scope: "external", name: basename(sourceAbsolute) };
}

/**
 * Record link counts and the Nest-relative paths of files edited or skipped during a move
 * or copy. Keep file contents out of the audit record.
 */
function auditLinks(tx: TransferTransaction) {
  const nest = (root: string) =>
    resolve(root) === resolve(tx.nestRootPath) ? ("same" as const) : ("other" as const);
  const edited = tx.linkOutcomes.flatMap((file) =>
    file.outcome === "edited"
      ? [{ nest: nest(file.editNestRootPath), path: file.editPath, links: file.links }]
      : [],
  );
  return {
    updated: edited.reduce((sum, file) => sum + file.links, 0),
    planned: tx.linkFiles.reduce((sum, file) => sum + file.edits.length, 0),
    edited,
    skipped: tx.linkOutcomes.flatMap((file) =>
      file.outcome === "skipped"
        ? [{ nest: nest(file.editNestRootPath), path: file.editPath, reason: file.reason }]
        : [],
    ),
  };
}

/**
 * Record the paths and hashes of files in this Nest whose links the move updated outside
 * the target. A null hash blocks undo without losing the other files' hashes.
 */
async function editedFilesOutside(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  targetPath: string,
): Promise<{ path: string; sha256: string | null }[]> {
  const files: { path: string; sha256: string | null }[] = [];
  for (const file of tx.linkOutcomes) {
    if (file.outcome !== "edited") continue;
    if (resolve(file.editNestRootPath) !== resolve(tx.nestRootPath)) continue;
    if (file.editPath === targetPath || file.editPath.startsWith(`${targetPath}/`)) continue;
    let sha256: string | null;
    try {
      const absolute = resolvePathWithinRoot(tx.nestRootPath, file.editPath).absolutePath;
      sha256 = (await hashFile(fs, absolute)).sha256;
    } catch {
      sha256 = null;
    }
    files.push({ path: file.editPath, sha256 });
  }
  return files;
}

/** Returns the source Nest root only for moves between Nests. */
export function otherSourceNest(
  tx: Pick<TransferTransaction, "operation" | "sourceNestRootPath" | "nestRootPath">,
): string | null {
  if (tx.operation !== "move" || !tx.sourceNestRootPath) return null;
  const root = resolve(tx.sourceNestRootPath);
  return root === resolve(tx.nestRootPath) ? null : root;
}

/**
 * Only moves between Nests need a source record. If the source Nest is gone, skip the
 * write so finishing the move won't recreate its `.nido` folder.
 */
export async function writeTransferSourceRecord(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  outcome: TransferAuditOutcome,
  recovered: boolean,
  now: () => string,
  keptPaths: string[] = [],
): Promise<void> {
  const nestRoot = otherSourceNest(tx);
  if (nestRoot === null) return;
  if ((await fs.stat(resolve(nestRoot, ".nido")))?.kind !== "directory") return;
  const sourceAbsolute = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
  const targetAbsolute = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  const ended = outcome !== "interrupted";
  const record: TransferSourceRecord = {
    schema: "nido.transfer-source-audit.v1",
    id: tx.id,
    operation: "move",
    principal: "local-owner",
    authority: tx.authority,
    sender: tx.sender,
    sourcePath: toDomainPath(relative(nestRoot, sourceAbsolute)) || ".",
    target: {
      nestId: tx.targetNestId,
      nestName: tx.targetNestName,
      path: toDomainPath(relative(tx.nestRootPath, targetAbsolute)) || ".",
    },
    startedAt: tx.startedAt,
    completedAt: ended ? now() : null,
    outcome,
    recovered,
    keptPaths,
    runner: ended ? null : tx.runner,
  };
  await writeJsonAtomic(fs, nestRoot, auditRelativePath(tx.id), record);
}

/** Clears the source record's runner if the record still exists. */
export async function releaseTransferSourceRecord(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
): Promise<void> {
  const nestRoot = otherSourceNest(tx);
  if (nestRoot === null) return;
  const path = await assertManagedFileSafe(fs, nestRoot, auditRelativePath(tx.id));
  if (!(await fs.stat(path))) return;
  const { data } = TransferSourceRecordSchema.safeParse(JSON.parse(await fs.readText(path)));
  if (!data?.runner) return;
  await writeJsonAtomic(fs, nestRoot, auditRelativePath(tx.id), { ...data, runner: null });
}

/**
 * Save the destination record first. If the source Nest is no longer writable, the move
 * can still finish without updating its source record.
 */
export async function writeTransferAudit(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  outcome: TransferAuditOutcome,
  recovered: boolean,
  now: () => string,
  /** The trash entry of the item the transfer's Replace moved out of the target. */
  replacedTrashEntryId: string | null = null,
  /** Nest-relative paths of the copied files that recovery left at the target. */
  keptPaths: string[] = [],
): Promise<string> {
  const targetAbsolute = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  const targetPath = toDomainPath(relative(tx.nestRootPath, targetAbsolute)) || ".";
  const done = outcome === "complete";
  const record: {
    schema: "nido.transfer-audit.v4";
    id: string;
    operation: TransferTransaction["operation"];
    principal: "local-owner";
    authority: TransferTransaction["authority"];
    sender: TransferTransaction["sender"];
    source: ReturnType<typeof auditSource>;
    targetPath: string;
    startedAt: string;
    completedAt: string;
    outcome: TransferAuditOutcome;
    recovered: boolean;
    links: ReturnType<typeof auditLinks>;
    digest: string | null;
    editedFiles: { path: string; sha256: string | null }[];
    replacedTrashEntryId: string | null;
    retitleId: string | null;
    keptPaths: string[];
  } = {
    schema: "nido.transfer-audit.v4",
    id: tx.id,
    operation: tx.operation,
    principal: "local-owner",
    authority: tx.authority,
    sender: tx.sender,
    source: auditSource(tx),
    targetPath,
    startedAt: tx.startedAt,
    completedAt: now(),
    outcome,
    recovered,
    links: auditLinks(tx),
    // How a finished transfer left things, so its undo can tell whether they changed since.
    digest: done ? await snapshotDigestAt(fs, targetAbsolute) : null,
    editedFiles:
      done && tx.operation === "move" ? await editedFilesOutside(fs, tx, targetPath) : [],
    replacedTrashEntryId,
    retitleId: tx.retitleId,
    keptPaths,
  };
  const path = await writeJsonAtomic(fs, tx.nestRootPath, auditRelativePath(tx.id), record);
  await writeTransferSourceRecord(fs, tx, outcome, recovered, now, keptPaths).catch(
    () => undefined,
  );
  return path;
}

export async function tryWriteTransferAudit(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  outcome: TransferAuditOutcome,
  recovered: boolean,
  now: () => string,
  keptPaths: string[] = [],
): Promise<boolean> {
  try {
    await writeTransferAudit(fs, tx, outcome, recovered, now, null, keptPaths);
    return true;
  } catch {
    return false;
  }
}
