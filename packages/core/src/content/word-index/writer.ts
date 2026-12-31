import type { Database } from "bun:sqlite";
import type { IndexableFile } from "./indexable-files.js";
import { folded } from "../name-search.js";
import { textParts } from "../text-parts.js";
import { listWords, wordsAreListed } from "./schema.js";

/** Keep the stamp even for binary files so we can skip them on the next update. */
export type ReadFile = { path: string; stamp: string; text: string | null };

const OLD_WORDS_SINCE = "old-words-since";

const isMarkdown = (path: string) => /\.md$/iu.test(path);

/** FTS5 can treat separators such as zero-width spaces as part of a word. */
const indexed = (text: string) => folded(text).replace(/[^\p{ASCII}\p{L}\p{N}]+/gu, " ");

const NO_PROPERTIES = { title: null, properties: "" };

export class WordIndexWriter {
  readonly #db: Database;
  readonly #now: () => number;
  readonly #inNest: boolean;

  constructor(db: Database, { now, inNest }: { now: () => number; inNest: boolean }) {
    this.#db = db;
    this.#now = now;
    this.#inNest = inNest;
  }

  compare(files: readonly IndexableFile[]): {
    gone: string[];
    changed: IndexableFile[];
    /** Deleted or changed files may leave old words in the index. */
    hasOldWords: boolean;
  } {
    const stamps = new Map(
      this.#db
        .query<{ path: string; stamp: string }, []>("SELECT path, stamp FROM files")
        .all()
        .map(({ path, stamp }) => [path, stamp]),
    );
    const changed = files.filter(({ path, stamp }) => stamps.get(path) !== stamp);
    const wasIndexed = changed.some(({ path }) => stamps.has(path));
    for (const { path } of files) stamps.delete(path);
    const markdownFirst = Object.groupBy(changed, ({ path }) =>
      isMarkdown(path) ? "md" : "other",
    );
    return {
      gone: [...stamps.keys()],
      changed: [...(markdownFirst.md ?? []), ...(markdownFirst.other ?? [])],
      hasOldWords: wasIndexed || stamps.size > 0,
    };
  }

  remove(paths: readonly string[]): void {
    if (paths.length === 0) return;
    this.#write(() => {
      for (const path of paths) this.#removeFile(path);
    });
  }

  put(files: readonly ReadFile[]): void {
    if (files.length === 0) return;
    const addFile = this.#db.query<{ id: number }, [string, string, string | null, number | null]>(
      "INSERT INTO files (path, stamp, title, length) VALUES (?, ?, ?, ?) RETURNING id",
    );
    const addText = this.#db.query("INSERT INTO text (rowid, properties, body) VALUES (?, ?, ?)");
    this.#write(() => {
      for (const { path, stamp, text } of files) {
        // Use a fresh ID because FTS5 can retain entries for the previous contents.
        this.#removeFile(path);
        const { title, properties, body } =
          this.#inNest && text !== null && isMarkdown(path)
            ? textParts(text)
            : { ...NO_PROPERTIES, body: text ?? "" };
        const length = text === null ? null : properties.length + body.length;
        const row = addFile.get(path, stamp, title, length);
        if (row && text !== null) addText.run(row.id, indexed(properties), indexed(body));
      }
    });
  }

  /** Milliseconds since the first deletion still awaiting cleanup. */
  oldWordsAge(): number {
    const row = this.#db
      .query<{ value: string }, [string]>("SELECT value FROM state WHERE name = ?")
      .get(OLD_WORDS_SINCE);
    return row ? this.#now() - Number(row.value) : 0;
  }

  listWords(): void {
    if (!wordsAreListed(this.#db)) this.#write(() => listWords(this.#db));
  }

  /** FTS5 marks entries as deleted until a merge removes them. */
  clean(): void {
    this.#write(() => {
      this.#db.run("INSERT INTO text (text) VALUES ('optimize')");
      this.#db.run("DELETE FROM words");
      listWords(this.#db);
    });
    // An active reader can keep old words in the WAL. Retain the timestamp to retry cleanup.
    if (!this.emptyLog()) return;
    this.#db.query("DELETE FROM state WHERE name = ?").run(OLD_WORDS_SINCE);
  }

  /** Return false if the checkpoint couldn't truncate the WAL. */
  emptyLog(): boolean {
    const emptied = this.#db.query<{ busy: number }, []>("PRAGMA wal_checkpoint(TRUNCATE)").get();
    return emptied?.busy === 0;
  }

  #write(work: () => void): void {
    this.#db.transaction(work).immediate();
  }

  #removeFile(path: string): void {
    const row = this.#db
      .query<{ id: number }, [string]>("DELETE FROM files WHERE path = ? RETURNING id")
      .get(path);
    if (!row) return;
    this.#db.query("DELETE FROM text WHERE rowid = ?").run(row.id);
    this.#db
      .query("INSERT OR IGNORE INTO state VALUES (?, ?)")
      .run(OLD_WORDS_SINCE, String(this.#now()));
  }
}
