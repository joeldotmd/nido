import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { leadingBom, replaceFileText, ReplaceFileError } from "../filesystem/replace-file.js";
import { planMoveLinks, readFileBytes, splice, type LinkEditFile } from "./move-links.js";
import { decodeText } from "./read.js";
import { type ExecutableTransferFileSystem } from "./transfer-filesystem.js";
import { recordTransferProgress } from "./transfer-state.js";
import type { LinkFileOutcome, TransferLinkResult, TransferTransaction } from "./transfer-types.js";

type FileKey = { nestRootPath: string; path: string };
type EditKey = { editNestRootPath: string; editPath: string };

const keyOf = (file: FileKey) => JSON.stringify([resolve(file.nestRootPath), file.path]);
/** A file by the place it's edited: a copied file and its original share their path before. */
const editKeyOf = (file: EditKey) =>
  JSON.stringify([resolve(file.editNestRootPath), file.editPath]);

/** Whether `pending` is `file`. A record from before Nido saved the edited place names it as before. */
function isPending(pending: FileKey & Partial<EditKey>, file: LinkEditFile): boolean {
  return pending.editNestRootPath !== undefined && pending.editPath !== undefined
    ? editKeyOf({ editNestRootPath: pending.editNestRootPath, editPath: pending.editPath }) ===
        editKeyOf(file)
    : keyOf(pending) === keyOf(file);
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function editedAt(file: Pick<LinkEditFile, "editNestRootPath" | "editPath">): string {
  return resolve(file.editNestRootPath, ...file.editPath.split("/"));
}

async function readIfThere(
  fs: ExecutableTransferFileSystem,
  path: string,
): Promise<Uint8Array | null> {
  try {
    return (await fs.stat(path))?.kind === "file" ? await readFileBytes(fs, path) : null;
  } catch {
    return null;
  }
}

/** The places a link outcome names, from the file's plan. */
function places(file: LinkEditFile) {
  return {
    nestRootPath: file.nestRootPath,
    path: file.path,
    editNestRootPath: file.editNestRootPath,
    editPath: file.editPath,
  };
}

/**
 * Writes `file`'s edits into `bytes`, its text now. The rest of the file stays as it was: line
 * endings, a BOM, its mode and its owner and group (`replaceFileText`). Returns false, having
 * written nothing, when the file changed after `bytes` were read.
 */
async function writeEdits(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  file: LinkEditFile,
  bytes: Uint8Array,
  now: () => string,
): Promise<boolean> {
  const text = decodeText(bytes);
  if (text === null) return false;
  const edited = splice(text, file.edits);
  // The record holds the file's new hash, BOM included, so recovery can tell it was written.
  const bom = leadingBom(bytes);
  const path = editedAt(file);
  await recordTransferProgress(
    fs,
    tx,
    {
      pendingLinkFile: {
        nestRootPath: file.nestRootPath,
        path: file.path,
        editNestRootPath: file.editNestRootPath,
        editPath: file.editPath,
        sha256: sha256(Buffer.from(bom + edited, "utf8")),
        links: file.edits.length,
      },
    },
    now,
  );
  let changed = false;
  await replaceFileText(fs, path, edited, bytes).catch((error: unknown) => {
    if (!(error instanceof ReplaceFileError)) throw error;
    changed = true;
  });
  if (changed) {
    await recordTransferProgress(fs, tx, { pendingLinkFile: null }, now);
    return false;
  }
  await recordTransferProgress(
    fs,
    tx,
    {
      pendingLinkFile: null,
      linkOutcome: { ...places(file), outcome: "edited", links: file.edits.length },
    },
    now,
  );
  return true;
}

async function recordSkipped(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  outcome: Extract<LinkFileOutcome, { outcome: "skipped" }>,
  now: () => string,
): Promise<void> {
  await recordTransferProgress(fs, tx, { linkOutcome: outcome }, now);
}

/**
 * A transfer's link step, once what moved is at the target and the source is gone, or what was
 * copied is at the target. Each file still as planned gets its planned edits. A moved file that
 * changed since gets its edits worked out again from its text now; when that can't be done
 * safely, it's left and listed. Safe to run again: a file already done is skipped, and so is one a
 * crash left written but not recorded.
 */
export async function updateTransferLinks(
  fs: ExecutableTransferFileSystem,
  tx: TransferTransaction,
  now: () => string,
): Promise<void> {
  const settled = new Set(tx.linkOutcomes.map(editKeyOf));
  const changed: LinkEditFile[] = [];
  for (const file of tx.linkFiles) {
    if (settled.has(editKeyOf(file))) continue;
    const bytes = await readIfThere(fs, editedAt(file));
    const pending = tx.pendingLinkFile;
    if (bytes && pending && isPending(pending, file) && sha256(bytes) === pending.sha256) {
      await recordTransferProgress(
        fs,
        tx,
        {
          pendingLinkFile: null,
          linkOutcome: { ...places(file), outcome: "edited", links: pending.links },
        },
        now,
      );
      continue;
    }
    if (bytes && sha256(bytes) === file.sha256 && (await writeEdits(fs, tx, file, bytes, now))) {
      continue;
    }
    changed.push(file);
  }
  if (changed.length === 0) return;
  // A file changed while the copy ran, so its links are someone's edits now: left as they are.
  if (tx.operation === "copy") {
    for (const file of changed) {
      const links = file.edits.length;
      await recordSkipped(
        fs,
        tx,
        { ...places(file), outcome: "skipped", reason: "changed", links },
        now,
      );
    }
    return;
  }

  const targetAbsolute = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  const again = await planMoveLinks(
    {
      sourceNestRootPath: tx.sourceNestRootPath,
      sourceAbsolutePath: resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath,
      targetNestRootPath: tx.nestRootPath,
      targetPath: relative(resolve(tx.nestRootPath), targetAbsolute).split(sep).join("/"),
      sourceKind: tx.snapshot.kind,
    },
    { fs, moved: { files: changed.map(({ nestRootPath, path }) => ({ nestRootPath, path })) } },
  );
  const planned = new Map(changed.map((file) => [keyOf(file), file]));
  for (const file of again.files) {
    const bytes = await readIfThere(fs, editedAt(file));
    if (bytes && sha256(bytes) === file.sha256 && (await writeEdits(fs, tx, file, bytes, now))) {
      continue;
    }
    const links = file.edits.length;
    await recordSkipped(
      fs,
      tx,
      { ...places(file), outcome: "skipped", reason: "changed", links },
      now,
    );
  }
  for (const file of again.skipped) {
    const was = planned.get(keyOf(file));
    if (!was) continue;
    await recordSkipped(
      fs,
      tx,
      { ...places(was), outcome: "skipped", reason: file.reason, links: file.links },
      now,
    );
  }
}

/** What the link step did, for the transfer's result. */
export function transferLinkResult(tx: TransferTransaction): TransferLinkResult {
  return {
    edited: tx.linkOutcomes.filter((file) => file.outcome === "edited"),
    skipped: tx.linkOutcomes.filter((file) => file.outcome === "skipped"),
  };
}

/**
 * The snapshot paths of the copy's originals the link step may have edited: a link in one that
 * would match the copy too gets the path it reaches now.
 */
export function linkEditedSourcePaths(tx: TransferTransaction): Set<string> {
  const source = resolvePathWithinRoot(tx.sourceRootPath, tx.sourcePath).absolutePath;
  return new Set(
    tx.linkFiles
      .map((file) => relative(source, editedAt(file)).split(sep).join("/"))
      .filter((path) => path === "" || (!path.startsWith("..") && !isAbsolute(path)))
      .map((path) => path || "."),
  );
}

/** The snapshot paths of the moved files the link step may have edited. */
export function linkEditedSnapshotPaths(tx: TransferTransaction): Set<string> {
  const target = resolvePathWithinRoot(tx.targetRootPath, tx.targetPath).absolutePath;
  return new Set(
    tx.linkFiles
      .filter((file) => file.movesWithSource)
      .map((file) => relative(target, editedAt(file)).split(sep).join("/") || "."),
  );
}
