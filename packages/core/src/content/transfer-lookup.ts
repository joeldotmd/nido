import { join, resolve } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isValidUuidv7 } from "../utils/id.js";
import { isChangeRunning } from "./change-runner.js";
import type { MoveReplaced } from "./move-review.js";
import { requireTransferFs } from "./transfer-filesystem.js";
import { peekTransferTransaction, transactionRelativePath } from "./transfer-state.js";
import type { TransferAuditRecord } from "./transfer-types.js";
import { openTrashEntry } from "./trash-read.js";
import { findChange } from "./undo/change-lookup.js";

export type FoundTransfer = {
  /** The destination Nest stores the transfer record. */
  nestRoot: string;
  operation: "move" | "copy";
} & (
  | {
      state: "unfinished";
      running: boolean;
      /** Both paths are absolute. */
      from: string;
      to: string;
      /** Null when the item comes from outside every Nest. */
      sourceNest: string | null;
    }
  | { state: "ended"; record: TransferAuditRecord; replaced: MoveReplaced | null }
);

/** An unfinished transfer has an unreadable record. */
export class UnreadableTransferError extends Error {
  constructor(
    /** The record's absolute path. */
    readonly path: string,
    options: ErrorOptions,
  ) {
    super(`Unable to read the transfer record at \`${path}\``, options);
    this.name = "UnreadableTransferError";
  }
}

/**
 * Look up a running, stopped, or completed transfer by ID without changing it.
 * Returns null for other changes or if this Nest is only the source.
 * Throws `UnreadableTransferError` if the unfinished transfer record can't be read.
 */
export async function findTransfer(nestRoot: string, id: string): Promise<FoundTransfer | null> {
  // Validate the ID before using it in a path under `.nido`.
  if (!isValidUuidv7(id)) return null;
  const fs = nodeFileSystem;
  requireTransferFs(fs);
  const unfinished = await peekTransferTransaction(fs, nestRoot, id).catch((cause: unknown) => {
    throw new UnreadableTransferError(join(nestRoot, transactionRelativePath(id)), { cause });
  });
  if (unfinished) {
    const running = await isChangeRunning(unfinished);
    // A transfer can finish between reading its record and checking who's running it.
    if (running || (await peekTransferTransaction(fs, nestRoot, id))) {
      const { operation, sourceRootPath, sourcePath, targetRootPath, targetPath } = unfinished;
      return {
        nestRoot,
        operation,
        state: "unfinished",
        running,
        from: resolve(sourceRootPath, sourcePath),
        to: resolve(targetRootPath, targetPath),
        sourceNest: unfinished.sourceNestRootPath ?? null,
      };
    }
  }
  const change = await findChange(nestRoot, id);
  if (change?.kind !== "transfer") return null;
  const { record } = change;
  const replaced = record.replacedTrashEntryId;
  return {
    nestRoot,
    operation: record.operation,
    state: "ended",
    record,
    replaced: replaced === null ? null : await replacedItem(nestRoot, replaced),
  };
}

/** A missing or unreadable trash entry doesn't invalidate the transfer result. */
async function replacedItem(nestRoot: string, entryId: string): Promise<MoveReplaced | null> {
  const entry = await openTrashEntry(nestRoot, entryId).catch(() => null);
  if (!entry?.record) return null;
  const { name, kind, path } = entry.record;
  return { id: entryId, name, kind, path };
}
