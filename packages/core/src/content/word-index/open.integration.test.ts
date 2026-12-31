import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nestAccess } from "./access.js";
import {
  isBusyIndexError,
  makeWordIndex,
  openCurrentWordIndex,
  openWordIndexForSearch,
} from "./open.js";
import { ensureWordIndexFolder, wordIndexPath } from "./place.js";

const NEST_ID = "0199f3a2-0000-7000-8000-000000000001";
const hasModes = process.platform !== "win32";

let home: string;
let nest: string;
let path: string;
let opened: Database[];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "nido-word-index-"));
  nest = join(home, "nests", "sample");
  await mkdir(join(home, ".nido"));
  await mkdir(nest, { recursive: true });
  await ensureWordIndexFolder(home);
  path = wordIndexPath(home, NEST_ID);
  opened = [];
});

afterEach(async () => {
  for (const db of opened) db.close();
  await rm(home, { recursive: true, force: true });
});

async function open(): Promise<Database> {
  const access = await nestAccess(nest);
  const db = (await openCurrentWordIndex(path, access)) ?? (await makeWordIndex(path, access));
  if (!db) throw new Error("This system or drive doesn't support word indexes.");
  opened.push(db);
  return db;
}

const add = (db: Database, id: number, properties: string, body: string) =>
  db.query("INSERT INTO text (rowid, properties, body) VALUES (?, ?, ?)").run(id, properties, body);

const find = (db: Database, query: string) =>
  db
    .query<{ rowid: number }, [string]>(
      "SELECT rowid FROM text WHERE text MATCH ? ORDER BY bm25(text, 2, 1)",
    )
    .all(query)
    .map(({ rowid }) => rowid);

describe("the word index", () => {
  test("ignores accents and matches prefixes, phrases, and properties", async () => {
    const db = await open();
    add(db, 1, "tags: huerto", "La sesión de otoño: manzanos y judías");
    add(db, 2, "", "plant the beans in the huerto");
    add(db, 3, "", "beans the plant");

    expect(find(db, "sesion")).toEqual([1]);
    expect(find(db, "sesio\u0301n")).toEqual([1]);
    expect(find(db, "ses*")).toEqual([1]);
    expect(find(db, '"the beans"')).toEqual([2]);
    expect(find(db, "huerto")).toEqual([1, 2]);
    expect(
      db.query("SELECT term FROM vocabulary WHERE instr(term, 'zano') > 0 ORDER BY term").all(),
    ).toEqual([{ term: "manzanos" }]);
  });

  test("replaces old words when a row ID is reused", async () => {
    const db = await open();
    add(db, 1, "", "beans");
    add(db, 2, "", "beans");
    db.run("DELETE FROM text WHERE rowid = 1");
    add(db, 1, "", "apples");
    expect(find(db, "beans")).toEqual([2]);
    expect(find(db, "apples")).toEqual([1]);
  });

  test("shows readers only committed changes during an update", async () => {
    const writer = await open();
    add(writer, 1, "", "beans");
    const reader = await openWordIndexForSearch(path);
    if (!reader) throw new Error("Couldn't open the word index for reading.");
    opened.push(reader);
    writer.run("BEGIN IMMEDIATE");
    add(writer, 2, "", "beans");
    expect(find(reader, "beans")).toEqual([1]);
    writer.run("COMMIT");
    expect(find(reader, "beans")).toEqual([1, 2]);
    expect(() => add(reader, 3, "", "beans")).toThrow();

    writer.close();
    reader.close();
    // Read-only accounts may be unable to recreate these files.
    expect(existsSync(`${path}-wal`)).toBe(true);
    expect(existsSync(`${path}-shm`)).toBe(true);
  });

  test("keeps indexed words after closing and reopening the database", async () => {
    const db = await open();
    add(db, 1, "", "beans");
    db.close();
    expect(find(await open(), "beans")).toEqual([1]);
  });

  test("rebuilds a damaged, truncated, or incompatible index", async () => {
    const spoil: ((file: string) => Promise<void>)[] = [
      (file) => writeFile(file, "not a database, just text".repeat(50)),
      async (file) => writeFile(file, (await readFile(file)).subarray(0, 5000)),
      async (file) => {
        const db = new Database(file);
        db.run("PRAGMA user_version = 99");
        db.close();
      },
    ];
    for (const change of spoil) {
      const db = await open();
      add(db, 1, "", "beans");
      db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
      db.close();
      await change(path);
      expect(find(await open(), "beans")).toEqual([]);
      opened.pop()?.close();
      await rm(path);
    }
  });

  test("preserves the index when a second writer hits a lock", async () => {
    const db = await open();
    add(db, 1, "", "beans");
    db.run("BEGIN IMMEDIATE");
    const other = await open();
    let error: unknown;
    try {
      add(other, 2, "", "beans");
    } catch (caught) {
      error = caught;
    }
    expect(isBusyIndexError(error)).toBe(true);
    db.run("COMMIT");
    expect(find(db, "beans")).toEqual([1]);
  });

  test("returns null for a missing or invalid index on read", async () => {
    expect(await openWordIndexForSearch(path)).toBeNull();
    await writeFile(path, "not a database, just text".repeat(50));
    expect(await openWordIndexForSearch(path)).toBeNull();
  });

  test("adds a Git ignore rule for the entire search folder", async () => {
    expect(await readFile(join(home, ".nido", "search", ".gitignore"), "utf8")).toBe("*\n");
  });

  test.if(hasModes)(
    "copies group permissions only on Linux and never grants public access",
    async () => {
      for (const [nestMode, indexMode] of [
        [0o700, 0o600],
        [0o750, 0o640],
        [0o770, 0o660],
        // Public folder access must never make the index public.
        [0o755, 0o640],
      ] as const) {
        await chmod(nest, nestMode);
        (await open()).close();
        for (const ending of ["", "-wal", "-shm"]) {
          expect((await stat(`${path}${ending}`)).mode & 0o777).toBe(
            process.platform === "linux" ? indexMode : 0o600,
          );
        }
      }
    },
  );
});
