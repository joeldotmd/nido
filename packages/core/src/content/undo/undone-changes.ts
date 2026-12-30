import { readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { isValidUuidv7 } from "../../utils/id.js";
import { UNDO_RECORDS_RELATIVE_DIR } from "./change-lookup.js";
import {
  UNDO_TRANSACTIONS_RELATIVE_DIR,
  UndoJournalSchema,
  type UndoJournal,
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

/** If the journal is unreadable, `undoes` is null because we can't identify the change. */
type UnfinishedJournal = { id: string; nestRoot: string; undoes: string | null };

/** Links an undo to the change it reverses and the changes its steps made. */
type UndoLink = { id: string; undoes: string; made: string[] };

export type UndoHistory = { links: UndoLink[]; unfinished: UnfinishedJournal[] };

export const journalRelativePath = (id: string) =>
  posix.join(UNDO_TRANSACTIONS_RELATIVE_DIR, `${id}.json`);

/** The IDs of the undo journals in this Nest. Only files named for an ID count. */
export async function listJournalIds(nestRoot: string): Promise<string[]> {
  const folder = join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"));
  const names = await readdir(folder).catch((error: unknown) => {
    if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) return [];
    throw error;
  });
  return names
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .filter(isValidUuidv7)
    .sort();
}

/**
 * The journal of an undo that hasn't finished, or null if none has this ID. Throws if the journal
 * can't be read.
 */
export async function readJournal(nestRoot: string, id: string): Promise<UndoJournal | null> {
  if (!isValidUuidv7(id)) return null;
  const path = join(nestRoot, ...journalRelativePath(id).split("/"));
  let text: string;
  try {
    text = await readRegularFile(path);
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) return null;
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Malformed undo transaction: "${path}"`);
  }
  const journal = UndoJournalSchema.safeParse(json);
  if (!journal.success) throw new Error(`Invalid undo transaction: ${journal.error.message}`);
  if (journal.data.id !== id) {
    throw new Error(`The record names another undo: "${journal.data.id}"`);
  }
  return journal.data;
}

async function readJournals(nestRoot: string) {
  const links: UndoLink[] = [];
  const unfinished: UnfinishedJournal[] = [];
  for (const id of await listJournalIds(nestRoot)) {
    try {
      const journal = await readJournal(nestRoot, id);
      // The undo may have finished and removed its journal after we listed the folder.
      if (!journal) continue;
      const { undoes, done, pendingTransferId } = journal;
      const made = done.map((step) => step.id);
      if (pendingTransferId) made.push(pendingTransferId);
      links.push({ id, undoes, made });
      unfinished.push({ id, nestRoot, undoes });
    } catch {
      unfinished.push({ id, nestRoot, undoes: null });
    }
  }
  return { links, unfinished };
}

/** Combines unfinished undo journals and completed undo records from all involved Nests. */
export async function readUndoHistory(nestRoots: string[]): Promise<UndoHistory> {
  // An undo saves its record before deleting its journal. Read journals first so we can't
  // miss both if the undo finishes between reads.
  const journals = await Promise.all(nestRoots.map(readJournals));
  const records = await Promise.all(
    nestRoots.map((nestRoot) => jsonFilesIn(nestRoot, UNDO_RECORDS_RELATIVE_DIR)),
  );
  const finished = records.flat().flatMap((json): UndoLink[] => {
    const record = UndoRecordSchema.safeParse(json);
    if (!record.success) return [];
    const { id, undoes, steps } = record.data;
    return [{ id, undoes, made: steps.map((step) => step.id) }];
  });
  return {
    links: [...journals.flatMap(({ links }) => links), ...finished],
    unfinished: journals.flatMap(({ unfinished }) => unfinished),
  };
}

/**
 * Traces an undo, a redo or any change their steps made back to the original change.
 */
export function firstChangeOf({ links }: UndoHistory, id: string): string {
  const seen = new Set<string>();
  let first = id;
  while (!seen.has(first)) {
    seen.add(first);
    const undo = links.find((link) => link.id === first);
    const madeBy = links.find((link) => link.made.includes(first));
    first = undo?.undoes ?? madeBy?.id ?? first;
  }
  return first;
}

/**
 * Returns an unfinished undo of the same original change, or null if none exists.
 * An unreadable journal blocks every undo in its Nest because we can't rule out a match.
 */
export function unfinishedUndoOf(history: UndoHistory, id: string): UnfinishedJournal | null {
  const first = firstChangeOf(history, id);
  return (
    history.unfinished.find((undo) => undo.undoes && firstChangeOf(history, undo.id) === first) ??
    history.unfinished.find((undo) => undo.undoes === null) ??
    null
  );
}
