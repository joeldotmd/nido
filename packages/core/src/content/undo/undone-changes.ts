import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  UNDO_TRANSACTIONS_RELATIVE_DIR,
  UndoJournalSchema,
  UndoRecordSchema,
  type UndoRecord,
} from "./undo-types.js";

async function jsonFilesIn(nestRoot: string, relativeDir: string): Promise<unknown[]> {
  const folder = join(nestRoot, ...relativeDir.split("/"));
  const names = await readdir(folder).catch(() => []);
  return Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name): Promise<unknown> => {
        try {
          return JSON.parse(await readRegularFile(join(folder, name)));
        } catch {
          return null;
        }
      }),
  );
}

/**
 * The undo that undid the change with this ID and wasn't undone itself, or null. `finished` is
 * false for one that stopped partway.
 */
export async function undoneBy(
  nestRoot: string,
  id: string,
): Promise<{ id: string; finished: boolean } | null> {
  const records = (await jsonFilesIn(nestRoot, UNDO_RECORDS_RELATIVE_DIR)).flatMap((json) => {
    const record = UndoRecordSchema.safeParse(json);
    return record.success ? [record.data] : [];
  });
  const journals = (await jsonFilesIn(nestRoot, UNDO_TRANSACTIONS_RELATIVE_DIR)).flatMap((json) => {
    const journal = UndoJournalSchema.safeParse(json);
    return journal.success ? [journal.data] : [];
  });
  const unfinished = journals.find(({ undoes }) => undoes === id);
  if (unfinished) return { id: unfinished.id, finished: false };
  const inForce = (undone: string): UndoRecord | undefined =>
    records.find((record) => record.undoes === undone && inForce(record.id) === undefined);
  const undo = inForce(id);
  return undo ? { id: undo.id, finished: true } : null;
}
