import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { ChatsStatePlaces } from "@nido/core";
import { ChatIndex, type SkippedTranscript } from "./chat-index";
import type { IndexedTranscript } from "./records";
import { chatIndexVersion, connect, storedVersion } from "./schema";

/** Reads every transcript in the Nest, for a rebuild. */
export type ReadTranscripts = () => Promise<Iterable<IndexedTranscript>>;

export type OpenedChatIndex = {
  index: ChatIndex;
  /** True when the index was made again from the transcripts. */
  rebuilt: boolean;
  /** Transcripts the rebuild left out, and why. */
  skipped: SkippedTranscript[];
};

/**
 * Opens the Nest's index. When the file is missing, isn't a SQLite database, or has another
 * version, it's removed and rebuilt from `readTranscripts`. Nothing in it is only here: the
 * transcripts hold every fact it keeps.
 */
export async function openChatIndex(
  places: ChatsStatePlaces,
  nestId: string,
  readTranscripts: ReadTranscripts,
): Promise<OpenedChatIndex> {
  const path = places.nestIndex(nestId);
  const current = openIfCurrent(path);
  if (current) return { index: new ChatIndex(current), rebuilt: false, skipped: [] };

  await removeIndex(path);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const transcripts = await readTranscripts();
  const db = connect(path);
  try {
    const skipped = ChatIndex.build(db, transcripts);
    return { index: new ChatIndex(db), rebuilt: true, skipped };
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * The open database at `path` when it's this version's index, else null. Only a file that isn't
 * a SQLite database, or is damaged, counts as missing. Any other error, such as a lock or a
 * permission error, is thrown, so a working index is never removed.
 */
function openIfCurrent(path: string): Database | null {
  if (!existsSync(path)) return null;
  let db: Database | undefined;
  try {
    db = connect(path);
    if (storedVersion(db) === chatIndexVersion) return db;
  } catch (error) {
    if (!isNotADatabase(error)) {
      db?.close();
      throw error;
    }
  }
  db?.close();
  return null;
}

function isNotADatabase(error: unknown): boolean {
  const code = typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined;
  return (
    typeof code === "string" &&
    (code.startsWith("SQLITE_NOTADB") || code.startsWith("SQLITE_CORRUPT"))
  );
}

/** Removes the index and the files SQLite keeps beside it. */
async function removeIndex(path: string): Promise<void> {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    await rm(`${path}${suffix}`, { force: true });
  }
}
