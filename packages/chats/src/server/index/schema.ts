import { Database } from "bun:sqlite";

/**
 * The index's shape, kept in SQLite's `user_version`. The index is derived from the transcripts,
 * so a version mismatch triggers a one-time rebuild. Version 2 adds `retry_of`.
 */
export const chatIndexVersion = 2;

// Every table is keyed by the IDs the transcripts give and has no hidden rowid, so indexing the
// same transcripts in any order, or rebuilding them, gives the same rows.
const tables = `
CREATE TABLE chats (
  id TEXT NOT NULL PRIMARY KEY,
  title TEXT NOT NULL,
  folder TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  -- The same instant in milliseconds, for sorting.
  last_activity_ms INTEGER NOT NULL,
  archived INTEGER NOT NULL,
  -- A JSON array of agent IDs, in the order they joined.
  agents TEXT NOT NULL,
  turns INTEGER NOT NULL,
  last_status TEXT
) WITHOUT ROWID;
CREATE INDEX chats_by_activity ON chats (archived, last_activity_ms DESC, id);

CREATE TABLE turns (
  chat_id TEXT NOT NULL,
  id TEXT NOT NULL,
  -- The turn's place in the transcript, from 0.
  position INTEGER NOT NULL,
  parent TEXT,
  agent TEXT NOT NULL,
  adapter_version TEXT,
  model TEXT,
  effort TEXT,
  mode TEXT,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  stop_reason TEXT,
  context_used INTEGER,
  context_size INTEGER,
  cost_amount REAL,
  cost_currency TEXT,
  -- A JSON array of { path, added, removed }.
  files TEXT NOT NULL,
  edit_of TEXT,
  retry_of TEXT,
  PRIMARY KEY (chat_id, id),
  UNIQUE (chat_id, position)
) WITHOUT ROWID;

CREATE TABLE rows (
  chat_id TEXT NOT NULL,
  -- \`<turn-id>:<place in the turn>\`.
  id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  -- The row's place in the chat, from 0.
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,
  PRIMARY KEY (chat_id, id),
  UNIQUE (chat_id, position)
) WITHOUT ROWID;
`;

/**
 * Opens the database at `path` (`:memory:` in tests), making the file when it's missing. Named
 * parameters bind without their `$`.
 */
export function connect(path: string): Database {
  return new Database(path, { create: true, strict: true });
}

/** Makes the tables and stamps the version. Run inside the transaction that fills them. */
export function createTables(db: Database): void {
  db.run(tables);
  db.run(`PRAGMA user_version = ${chatIndexVersion}`);
}

/** The file's version; 0 for an empty file. Throws when the file isn't a SQLite database. */
export function storedVersion(db: Database): number {
  const row = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
  return row?.user_version ?? 0;
}
