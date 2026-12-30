import { RecordedSenderSchema } from "./change-sender.js";
import { join, posix } from "node:path";
import { z } from "zod";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { isValidUuidv7 } from "../utils/id.js";
import { ensureManagedDirectory } from "./catalog-state.js";
import type { TrashFileSystem } from "./trash-state.js";
import { TransferAuthoritySchema } from "./transfer-types.js";

export const RESTORE_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "restores");

const IdSchema = z.string().refine(isValidUuidv7, "Expected UUIDv7");

/**
 * The record of one restore from the trash, `.nido/audit/restores/<id>.json`: the restore's own
 * ID, so it can be undone like any change. Never the item's content.
 */
export const RestoreRecordSchema = z.object({
  schema: z.literal("nido.restore-audit.v1"),
  id: IdSchema,
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /** The trash entry it came from. */
  entryId: IdSchema,
  /** Where it is now, Nest-relative. */
  path: z.string().min(1),
  restoredAt: z.string().datetime(),
  /**
   * What came back, as its snapshot digest (`scanTransferSnapshot`), so its undo can tell whether
   * it changed since. Null when it couldn't be scanned, such as an item holding a symlink.
   */
  digest: z.string().nullable(),
  /** With Replace: the trash entry of the item that was in its place. */
  replacedTrashEntryId: IdSchema.nullable(),
});
export type RestoreRecord = z.infer<typeof RestoreRecordSchema>;

/** Writes the restore's record, making `.nido/audit/restores` when needed. */
export async function writeRestoreRecord(
  fs: TrashFileSystem,
  nestRoot: string,
  record: RestoreRecord,
): Promise<void> {
  const folder = await ensureManagedDirectory(fs, nestRoot, RESTORE_RECORDS_RELATIVE_DIR);
  await writeTextAtomic(
    fs,
    join(folder, `${record.id}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );
}
