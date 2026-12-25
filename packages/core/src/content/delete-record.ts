import { join, posix } from "node:path";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { ensureManagedDirectory, type CatalogStateFileSystem } from "./catalog-state.js";
import type { DeleteRecord } from "./trash-types.js";

export const DELETE_RECORDS_RELATIVE_DIR = posix.join(".nido", "audit", "deletes");

/**
 * Write `interrupted` before deletion and update the record afterward. Never include item content.
 */
export async function writeDeleteRecord(
  fs: CatalogStateFileSystem,
  nestRoot: string,
  record: DeleteRecord,
): Promise<void> {
  const folder = await ensureManagedDirectory(fs, nestRoot, DELETE_RECORDS_RELATIVE_DIR);
  await writeTextAtomic(
    fs,
    join(folder, `${record.id}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );
}
