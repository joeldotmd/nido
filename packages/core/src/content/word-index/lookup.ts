import type { Database } from "bun:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";
import { hasWordStart, matchesOnlyAtStart } from "../folded-words.js";
import { folded } from "../name-search.js";
import { FOLDED_FURTHER, wordsAreListed } from "./schema.js";

export type IndexedFile = {
  stamp: string;
  title: string | null;
  /** Binary files have no text length. Empty text files have length zero. */
  length: number | null;
  /** Counts follow query order. Short words count once per file. */
  counts: { properties: number; body: number }[];
};

export type WordLookup = {
  /** Include files with no matches so search can skip reading them. */
  files: Map<string, IndexedFile>;
  /** Read these files to confirm possible matches. */
  unsure: Set<string>;
};

export type TextLookup = {
  files: Map<string, Pick<IndexedFile, "stamp" | "length">>;
  /** An unchanged file in `files` can match only if it's in this set. */
  mayMatch: Set<string>;
};

type FileRow = {
  id: number;
  path: string;
  stamp: string;
  title: string | null;
  length: number | null;
};
type PlaceRow = { doc: number; col: "properties" | "body"; count: number };

/** The index drops signs, so each one marks a boundary between parts. */
type Part = { text: string; startsWord: boolean; endsWord: boolean };

/** FTS5 uses an older Unicode version, so a missing non-ASCII word may still be in the file. */
const isKnown = (word: string) => /^[a-z\d]+$/u.test(word);

/** Shorter parts occur in too many files to be worth looking up. */
const SHORTEST_PART = 3;

const TERMS_AT_ONCE = 500;

const WORDS_AT_ONCE = 20_000;

/** Indexed words contain only letters and digits, so this sorts after the last word. */
const AFTER_ALL_WORDS = "\u{10FFFF}";

const PAUSE_AFTER_MS = 50;

/** A query can match half a surrogate pair even when the index treats the pair as one letter. */
const needsDirectSearch = (word: string) => FOLDED_FURTHER.test(word) || !word.isWellFormed();

const quoted = (words: string) => `"${words}"`;

function partsOf(word: string): Part[] {
  return [...word.matchAll(/[\p{L}\p{N}]+/gu)].map(({ 0: text, index }) => ({
    text,
    startsWord: index > 0,
    endsWord: index + text.length < word.length,
  }));
}

/**
 * Look up folded words in one snapshot so an update can't mix file stamps and word counts.
 * Return null if the query requires a direct search.
 */
export async function lookUpWords(
  db: Database,
  { words, phrase }: { words: readonly string[]; phrase: readonly string[] },
  signal: AbortSignal,
): Promise<WordLookup | null> {
  db.run("BEGIN");
  try {
    return await new Lookup(db, signal).run(words, phrase);
  } finally {
    db.run("ROLLBACK");
  }
}

/**
 * Find files that might contain the text, even within a word. Return null if no part
 * is long enough to look up or the query requires a direct search.
 */
export async function lookUpText(
  db: Database,
  text: string,
  signal: AbortSignal,
): Promise<TextLookup | null> {
  db.run("BEGIN");
  try {
    return await new Lookup(db, signal).runText(folded(text));
  } finally {
    db.run("ROLLBACK");
  }
}

class Lookup {
  readonly #db: Database;
  readonly #signal: AbortSignal;
  /** Only plain text search includes `left_out`. */
  #columns = "";
  #pausedAt = performance.now();

  constructor(db: Database, signal: AbortSignal) {
    this.#db = db;
    this.#signal = signal;
  }

  /** Yield between synchronous SQLite queries so timers and cancellation handlers can run. */
  async #isStopped(): Promise<boolean> {
    if (performance.now() - this.#pausedAt >= PAUSE_AFTER_MS) {
      await nextTurn();
      this.#pausedAt = performance.now();
    }
    return this.#signal.aborted;
  }

  async run(words: readonly string[], phrase: readonly string[]): Promise<WordLookup | null> {
    this.#columns = "{properties body} : ";
    const split = words.map((word) => {
      const parts = partsOf(word);
      const onlyAtStart = matchesOnlyAtStart(word);
      const [first] = parts;
      if (first && onlyAtStart && hasWordStart(word)) first.startsWord = true;
      return { word, onlyAtStart, parts, isPlain: first?.text === word };
    });
    if (split.some(({ parts }) => parts.length === 0)) return null;
    if (words.some(needsDirectSearch)) return null;

    const byId = new Map<number, { path: string; file: IndexedFile }>();
    for (const { id, path, ...row } of this.#files()) {
      byId.set(id, { path, file: { ...row, counts: [] } });
    }
    const unsure = new Set<number>();
    if (await this.#isStopped()) return null;
    const inner = await this.#termsWithInner(split.flatMap(({ parts }) => parts));
    if (this.#signal.aborted) return null;
    for (const { word, onlyAtStart, parts, isPlain } of split) {
      for (const { file } of byId.values()) file.counts.push({ properties: 0, body: 0 });
      const setCount = ({ doc, col, count }: PlaceRow) => {
        const counts = byId.get(doc)?.file.counts.at(-1);
        if (counts) counts[col] += count;
      };
      const [first] = parts;
      const terms = first && inner.get(first);
      if (isPlain && terms && !onlyAtStart) {
        if (terms.length === 0 && !isKnown(word)) return null;
        this.#preparePlaces();
        for (const term of terms) {
          // The index counts "rowToRow" once, but "row" matches twice.
          const repeats = term.split(word).length - 1;
          for (const row of this.#placesOf(term)) setCount({ ...row, count: row.count * repeats });
          if (await this.#isStopped()) return null;
        }
        continue;
      }
      let having: Set<number> | undefined;
      for (const part of parts) {
        const files = await this.#having(part, inner.get(part));
        if (this.#signal.aborted) return null;
        if (files.size === 0 && !isKnown(part.text)) return null;
        having = having ? having.intersection(files) : files;
      }
      for (const id of having ?? []) {
        if (isPlain) setCount({ doc: id, col: "body", count: 1 });
        else unsure.add(id);
      }
    }
    if (phrase.length > 1) {
      for (const id of this.#withPhrase(phrase, byId)) unsure.add(id);
    }
    const files = new Map([...byId.values()].map(({ path, file }) => [path, file]));
    const paths = [...unsure].flatMap((id) => byId.get(id)?.path ?? []);
    return { files, unsure: new Set(paths) };
  }

  async runText(text: string): Promise<TextLookup | null> {
    const parts = partsOf(text).filter((part) => part.text.length >= SHORTEST_PART);
    if (parts.length === 0 || needsDirectSearch(text)) return null;
    const inner = await this.#termsWithInner(parts);
    let having: Set<number> | undefined;
    for (const part of parts) {
      const files = await this.#having(part, inner.get(part));
      if (this.#signal.aborted || (files.size === 0 && !isKnown(part.text))) return null;
      having = having ? having.intersection(files) : files;
    }
    const files: TextLookup["files"] = new Map();
    const mayMatch = new Set<string>();
    for (const { id, path, stamp, length } of this.#files()) {
      files.set(path, { stamp, length });
      if (having?.has(id)) mayMatch.add(path);
    }
    return { files, mayMatch };
  }

  #files(): FileRow[] {
    return this.#db
      .query<FileRow, []>(
        "SELECT id, path, stamp, title, length FROM files WHERE NOT read_directly",
      )
      .all();
  }

  /**
   * FTS5 matches whole words and prefixes. Scan the word list once for all other matches.
   */
  async #termsWithInner(parts: readonly Part[]): Promise<Map<Part, string[]>> {
    const terms = new Map<Part, string[]>();
    for (const part of parts) if (!part.startsWord) terms.set(part, []);
    if (terms.size === 0) return terms;
    const [table, column] = wordsAreListed(this.#db) ? ["words", "word"] : ["vocabulary", "term"];
    const wanted = [...terms.keys()];
    const anyPart = wanted.map(({ endsWord }) =>
      endsWord ? `${column} LIKE '%' || ?` : `instr(${column}, ?) > 0`,
    );
    const nextStart = this.#db.query<{ term: string }, [string]>(
      `SELECT ${column} AS term FROM ${table} WHERE ${column} >= ? ORDER BY ${column} LIMIT 1 OFFSET ${WORDS_AT_ONCE}`,
    );
    const matching = this.#db.query<{ term: string }, string[]>(
      `SELECT ${column} AS term FROM ${table}
       WHERE ${column} >= ? AND ${column} < ? AND (${anyPart.join(" OR ")})`,
    );
    // Scan in batches so we can check for a timeout or cancellation between queries.
    for (let start: string | undefined = ""; start !== undefined;) {
      const end: string | undefined = nextStart.get(start)?.term;
      const texts = wanted.map(({ text }) => text);
      for (const { term } of matching.all(start, end ?? AFTER_ALL_WORDS, ...texts)) {
        for (const [{ text, endsWord }, fitting] of terms) {
          if (endsWord ? term.endsWith(text) : term.includes(text)) fitting.push(term);
        }
      }
      if (await this.#isStopped()) break;
      start = end;
    }
    return terms;
  }

  #preparePlaces(): void {
    this.#db.run(
      "CREATE VIRTUAL TABLE IF NOT EXISTS temp.places USING fts5vocab(main, text, 'instance')",
    );
  }

  #placesOf(term: string): PlaceRow[] {
    return this.#db
      .query<PlaceRow, [string]>(
        "SELECT doc, col, count(*) AS count FROM temp.places WHERE term = ? AND col <> 'left_out' GROUP BY doc, col",
      )
      .all(term);
  }

  /** Skip counting occurrences when only file IDs matter. */
  async #having({ text, endsWord }: Part, terms?: readonly string[]): Promise<Set<number>> {
    if (!terms) return new Set(this.#matching(endsWord ? quoted(text) : `${quoted(text)} *`));
    const ids = new Set<number>();
    for (let at = 0; at < terms.length; at += TERMS_AT_ONCE) {
      const query = terms
        .slice(at, at + TERMS_AT_ONCE)
        .map(quoted)
        .join(" OR ");
      for (const id of this.#matching(query)) ids.add(id);
      if (await this.#isStopped()) break;
    }
    return ids;
  }

  /**
   * FTS5 treats a comma like a space. Check the original separators in each candidate file.
   */
  #withPhrase(
    phrase: readonly string[],
    files: ReadonlyMap<number, { file: IndexedFile }>,
  ): number[] {
    const inRow = phrase.flatMap((word) => partsOf(word).map(({ text }) => text)).join(" ");
    const startsAnywhere = !hasWordStart(phrase[0] ?? "");
    const ids = startsAnywhere ? [...files.keys()] : this.#matching(`${quoted(inRow)} *`);
    return ids.filter((id) =>
      files.get(id)?.file.counts.every(({ properties, body }) => properties + body > 0),
    );
  }

  #matching(query: string): number[] {
    return this.#db
      .query<{ rowid: number }, [string]>("SELECT rowid FROM text WHERE text MATCH ?")
      .all(`${this.#columns}(${query})`)
      .map(({ rowid }) => rowid);
  }
}
