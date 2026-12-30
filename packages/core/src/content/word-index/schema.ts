import type { Database } from "bun:sqlite";

/** A version change triggers a rebuild from the Nest's files. */
export const WORD_INDEX_VERSION = 1;

// FTS5 stores words and positions without keeping a copy of the text.
// Each rowid matches files.id. Binary files have no row in text.
// `words` caches distinct terms so substring searches don't scan the entire FTS5 index.
const TABLES = `
CREATE TABLE files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  stamp TEXT NOT NULL,
  title TEXT,
  length INTEGER NOT NULL
);
CREATE VIRTUAL TABLE text USING fts5(
  properties, body, content = '', contentless_delete = 1, tokenize = 'unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE vocabulary USING fts5vocab(text, 'row');
CREATE TABLE words (word TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE state (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
`;

export function createTables(db: Database): void {
  db.transaction(() => {
    db.run(TABLES);
    db.run(`PRAGMA user_version = ${WORD_INDEX_VERSION}`);
  })();
}

/** An empty database reports version 0. */
export function storedVersion(db: Database): number {
  return db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
}

const WORDS_LISTED_UP_TO = "words-listed-up-to";

/** Each insert gets a new ID, even when replacing a file. */
const NEWEST = "SELECT CAST(coalesce(max(id), 0) AS TEXT) FROM files";

/** An interrupted update can leave `words` behind the last batch of files. */
export function wordsAreListed(db: Database): boolean {
  const row = db
    .query<{ listed: number }, [string]>(
      `SELECT value = (${NEWEST}) AS listed FROM state WHERE name = ?`,
    )
    .get(WORDS_LISTED_UP_TO);
  return row?.listed === 1;
}

/** Update the word list and its last file ID in the same transaction. */
export function listWords(db: Database): void {
  db.run("INSERT OR IGNORE INTO words SELECT term FROM vocabulary");
  db.query(`INSERT OR REPLACE INTO state VALUES (?, (${NEWEST}))`).run(WORDS_LISTED_UP_TO);
}
