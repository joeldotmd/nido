import { nodeFileSystem } from "../filesystem/filesystem.js";
import { isValidUuidv7 } from "../utils/id.js";
import type { TransferProgressReport } from "./move-review.js";
import { requireTransferFs } from "./transfer-filesystem.js";
import { peekTransferTransaction } from "./transfer-state.js";
import type { ContentTransferOptions } from "./transfer-types.js";

/**
 * Changes nothing, so it's safe while the transfer runs in any process, or after it stopped. Null
 * means there's no record: the transfer finished, rolled back, or never started.
 */
export async function readTransferProgress(
  nestRootPath: string,
  id: string,
  options: Pick<ContentTransferOptions, "fs"> = {},
): Promise<TransferProgressReport | null> {
  const fs = options.fs ?? nodeFileSystem;
  requireTransferFs(fs);
  // The ID names a file under `.nido`, so nothing but an ID may reach the path.
  if (!isValidUuidv7(id)) throw new Error(`Not a transfer ID: "${id}"`);
  const tx = await peekTransferTransaction(fs, nestRootPath, id);
  if (!tx) return null;
  return {
    stage: tx.stage,
    entries: {
      total: tx.snapshot.entries.length,
      copied: tx.createdTargetPaths.length,
      removed: tx.removedSourcePaths.length,
    },
    linkFiles: { total: tx.linkFiles.length, done: tx.linkOutcomes.length },
  };
}
