import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { trashRetentionMs, type TrashRetention } from "../settings/setting-choices.js";
import { forgetDeletedPages, type KnownMoves } from "./block-move/forget-deleted-pages.js";
import {
  readTrashEntry,
  readTrashRows,
  removeTrashEntry,
  trashFolderState,
  TRASH_RELATIVE_DIR,
  type TrashFileSystem,
} from "./trash-state.js";
import { trashExpiresAt } from "./trash-text.js";

export type TrashPurgeOptions = {
  /** The time in trash in force. "Never" deletes nothing. */
  retention: TrashRetention;
  fs?: TrashFileSystem;
  now?: () => Date;
  /**
   * Give each entry its own turn so saves can run between deletions. By default, deletions
   * don't wait for other changes in the Nest.
   */
  inTurn?: <T>(task: () => Promise<T>) => Promise<T>;
  /**
   * Reads the time in trash again when the entry gets its turn. If the setting changed
   * during the wait and the entry is no longer expired, Core keeps it.
   */
  retentionNow?: () => Promise<TrashRetention>;
};

export type TrashPurgeResult = {
  /** Entries deleted by this call. */
  deleted: number;
  /** Entries that had expired and couldn't be deleted. They're tried again at the next check. */
  failed: number;
};

/**
 * Deletes every entry whose time in trash is up and ends its audit record with `expired`. A
 * damaged entry has no `trashedAt`, so it never expires. A missing or damaged trash folder deletes
 * nothing and isn't repaired. One entry that fails doesn't stop the others. Safe to run twice at
 * once: an entry already gone isn't counted.
 */
export async function purgeExpiredTrash(
  nestRoot: string,
  options: TrashPurgeOptions,
): Promise<TrashPurgeResult> {
  const result: TrashPurgeResult = { deleted: 0, failed: 0 };
  if (trashRetentionMs(options.retention) === null) return result;
  const fs = options.fs ?? nodeFileSystem;
  if ((await trashFolderState(fs, nestRoot)) !== "folder") return result;
  const now = options.now ?? (() => new Date());
  const startedAt = now().getTime();
  const inTurn = options.inTurn ?? ((task) => task());
  const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
  const known: KnownMoves = new Map();
  for (const row of await readTrashRows(fs, trashFolder)) {
    const hasExpired = (retention: TrashRetention) => {
      const expiresAt = trashExpiresAt(row.trashedAt, retention);
      return expiresAt !== null && Date.parse(expiresAt) <= startedAt;
    };
    if (!hasExpired(options.retention)) continue;
    try {
      const removed = await inTurn(async () => {
        if (options.retentionNow && !hasExpired(await options.retentionNow())) return "kept";
        const { record } = await readTrashEntry(fs, trashFolder, row.id);
        return removeTrashEntry(
          fs,
          nestRoot,
          row.id,
          record,
          {
            outcome: "expired",
            endedAt: now().toISOString(),
            restoredTo: null,
            endedAuthority: null,
            endedSender: null,
          },
          (item) => forgetDeletedPages(nestRoot, item, known),
        );
      });
      if (removed === "removed") result.deleted += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}
