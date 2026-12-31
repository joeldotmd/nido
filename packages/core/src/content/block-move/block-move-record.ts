/** Record block moves so they can be undone. */

import { join, posix } from "node:path";
import { z } from "zod";
import { writeTextAtomic } from "../../filesystem/atomic-write.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { isValidUuidv7 } from "../../utils/id.js";
import { ensureManagedDirectory } from "../catalog-state.js";
import { RecordedSenderSchema, type ChangeSender } from "../change-sender.js";
import { textRevision } from "../page-edit/text-revision.js";
import { TransferAuthoritySchema, type TransferAuthority } from "../transfer-types.js";
import type { ChangedPage } from "./block-move-texts.js";

export const BLOCK_MOVE_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "block-moves");

const IdSchema = z.string().refine(isValidUuidv7, "Expected UUIDv7");

/**
 * One block move, `.nido/audit/block-moves/<id>.json`: paths and hashes only. The pages' text is in
 * a file with the same ID for as long as the move can be undone (`block-move-texts.ts`).
 */
export const BlockMoveRecordSchema = z.object({
  schema: z.literal("nido.block-move-audit.v1"),
  id: IdSchema,
  principal: z.literal("local-owner"),
  authority: TransferAuthoritySchema,
  sender: RecordedSenderSchema,
  /**
   * The source lost the blocks, the target received them, and a link page had only its links
   * updated.
   */
  pages: z.array(
    z.object({
      path: z.string().min(1),
      role: z.enum(["source", "target", "link"]),
      /** SHA-256 of the page's text, without a byte order mark. */
      before: z.string(),
      after: z.string(),
    }),
  ),
  /**
   * Each new page's path and snapshot digest. A null digest means the snapshot couldn't be read. For
   * an undo or redo, only the pages that stayed because they had changed, without a digest.
   */
  created: z.array(z.object({ path: z.string().min(1), digest: z.string().nullable() })),
  completedAt: z.string().datetime(),
});
export type BlockMoveRecord = z.infer<typeof BlockMoveRecordSchema>;

/** Records the move whose texts have this ID. */
export async function writeBlockMoveRecord(
  nestRoot: string,
  id: string,
  pages: ChangedPage[],
  created: BlockMoveRecord["created"],
  options: { authority: TransferAuthority; sender?: ChangeSender; now?: () => Date },
): Promise<BlockMoveRecord> {
  const record: BlockMoveRecord = {
    schema: "nido.block-move-audit.v1",
    id,
    principal: "local-owner",
    authority: options.authority,
    sender: options.sender ?? null,
    pages: pages.map(({ path, role, before, after }) => ({
      path,
      role,
      before: textRevision(before, false),
      after: textRevision(after, false),
    })),
    created,
    completedAt: (options.now?.() ?? new Date()).toISOString(),
  };
  const folder = await ensureManagedDirectory(
    nodeFileSystem,
    nestRoot,
    BLOCK_MOVE_RECORDS_RELATIVE_DIR,
  );
  await writeTextAtomic(
    nodeFileSystem,
    join(folder, `${id}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );
  return record;
}
