import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import type { NestAccess } from "./access.js";
import { removeWordIndex, WORD_INDEX_FILE_ENDINGS } from "./place.js";
import { createTables, storedVersion, WORD_INDEX_VERSION } from "./schema.js";

// Load `bun:sqlite` lazily so other Core code can run without it.

/** A lock is temporary. Only corruption or an invalid database warrants removal here. */
export function isDamagedIndexError(error: unknown): boolean {
  return /^SQLITE_(?:NOTADB|CORRUPT)/u.test(fileErrorCode(error) ?? "");
}

export function isBusyIndexError(error: unknown): boolean {
  return /^SQLITE_(?:BUSY|LOCKED)/u.test(fileErrorCode(error) ?? "");
}

const ACCESS_MARK = "nest-access";

/**
 * Remove damaged indexes and those with outdated versions or permissions.
 * Let callers retry a locked index.
 */
export async function openCurrentWordIndex(
  path: string,
  access: NestAccess,
): Promise<Database | null> {
  if (!existsSync(path)) return null;
  const db = await openCurrent(path, access.mark);
  if (!db) await removeWordIndex(path);
  return db;
}

/** Return null if SQLite or the drive lacks support. */
export async function makeWordIndex(path: string, access: NestAccess): Promise<Database | null> {
  // Set permissions before SQLite can create files with broader inherited access.
  await removeWordIndex(path);
  let db: Database | null = null;
  try {
    for (const ending of WORD_INDEX_FILE_ENDINGS) {
      await writeFile(`${path}${ending}`, "", { flag: "wx", mode: 0o600 });
      await access.apply(`${path}${ending}`);
    }
    db = await connect(path);
    if (db && canCreateTables(db)) {
      db.query("INSERT INTO state VALUES (?, ?)").run(ACCESS_MARK, access.mark);
      return db;
    }
  } catch (error) {
    db?.close();
    await removeWordIndex(path);
    throw error;
  }
  db?.close();
  await removeWordIndex(path);
  return null;
}

async function openCurrent(path: string, accessMark: string): Promise<Database | null> {
  let db: Database | null = null;
  try {
    db = await connect(path);
    if (db && storedVersion(db) === WORD_INDEX_VERSION) {
      const row = db
        .query<{ value: string }, [string]>("SELECT value FROM state WHERE name = ?")
        .get(ACCESS_MARK);
      if (row?.value === accessMark) return db;
    }
  } catch (error) {
    if (!isDamagedIndexError(error)) {
      db?.close();
      throw error;
    }
  }
  db?.close();
  return null;
}

async function connect(path: string): Promise<Database | null> {
  const { constants, Database } = await import("bun:sqlite");
  const db = new Database(path, { readwrite: true, create: false, strict: true });
  try {
    const mode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL").get();
    if (mode?.journal_mode !== "wal") {
      db.close();
      return null;
    }
    // Read-only accounts may lack permission to recreate the WAL and shared memory files.
    db.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, 1);
    db.run("PRAGMA synchronous = NORMAL");
    // Overwrite freed space when FTS5 removes deleted entries.
    db.run("PRAGMA secure_delete = ON");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** SQLite reports missing FTS5 support or a version before 3.43 as `SQLITE_ERROR` here. */
function canCreateTables(db: Database): boolean {
  try {
    createTables(db);
    return true;
  } catch (error) {
    if (fileErrorCode(error) === "SQLITE_ERROR") return false;
    throw error;
  }
}

/** Return null if the current index can't be opened for reading. */
export async function openWordIndexForSearch(path: string): Promise<Database | null> {
  if (!existsSync(path)) return null;
  const { Database } = await import("bun:sqlite");
  let db: Database | undefined;
  try {
    db = new Database(path, { readonly: true, strict: true });
    if (storedVersion(db) === WORD_INDEX_VERSION) return db;
  } catch {
    // Missing permissions or a damaged database can prevent a read.
  }
  db?.close();
  return null;
}
