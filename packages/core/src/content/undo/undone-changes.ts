import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { readRegularFile } from "../../filesystem/regular-file.js";
import { isValidUuidv7 } from "../../utils/id.js";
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

/** An undo's journal. `undoes` is null when the journal can't be read. */
type UnfinishedJournal = { id: string; nestRoot: string; undoes: string | null };

/** What ties an undo to other changes: the one it undoes and those its own steps made. */
type UndoLink = { id: string; undoes: string; made: string[] };

export type UndoHistory = { links: UndoLink[]; unfinished: UnfinishedJournal[] };

async function readJournals(nestRoot: string) {
  const folder = join(nestRoot, ...UNDO_TRANSACTIONS_RELATIVE_DIR.split("/"));
  const names = await readdir(folder).catch((error: unknown) => {
    if (["ENOENT", "ENOTDIR"].includes(fileErrorCode(error) ?? "")) return [];
    throw error;
  });
  const links: UndoLink[] = [];
  const unfinished: UnfinishedJournal[] = [];
  for (const name of names) {
    const id = name.slice(0, -".json".length);
    if (!name.endsWith(".json") || !isValidUuidv7(id)) continue;
    try {
      const text = await readRegularFile(join(folder, name));
      const { undoes, done, pendingTransferId, ...journal } = UndoJournalSchema.parse(
        JSON.parse(text),
      );
      if (journal.id !== id) throw new Error("The journal names another undo.");
      const made = done.map((step) => step.id);
      if (pendingTransferId) made.push(pendingTransferId);
      links.push({ id, undoes, made });
      unfinished.push({ id, nestRoot, undoes });
    } catch (error) {
      // An undo that finished since the folder was read has removed its journal.
      if (fileErrorCode(error) !== "ENOENT") unfinished.push({ id, nestRoot, undoes: null });
    }
  }
  return { links, unfinished };
}

/** The undos these Nests know of, finished or not. */
export async function readUndoHistory(nestRoots: string[]): Promise<UndoHistory> {
  // Read the journals first: an undo that finishes meanwhile saves its record, then removes its
  // journal, so one of the two reads finds it.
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
 * The change that started the chain `id` is in. An undo, its redo and the changes they made all
 * lead back to the change that was undone first.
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
 * An unfinished undo in the same chain as `id`, or null. A journal that can't be read counts, since
 * it may be one.
 */
export function unfinishedUndoOf(history: UndoHistory, id: string): UnfinishedJournal | null {
  const first = firstChangeOf(history, id);
  return (
    history.unfinished.find((undo) => undo.undoes && firstChangeOf(history, undo.id) === first) ??
    history.unfinished.find((undo) => undo.undoes === null) ??
    null
  );
}
