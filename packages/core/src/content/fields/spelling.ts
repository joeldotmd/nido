// How numbers and `true`/`false` are spelled in a page's frontmatter. YAML reads `1.10` as 1.1 and
// `007` as 7, but as text or a choice's name they are what the file says.

import { isPlainObject } from "../../settings/settings-evaluate.js";
import { parseFrontmatter } from "../../utils/frontmatter.js";

/** Frontmatter as `parseFrontmatter` gives it: its data, and its text between the `---` lines. */
export interface Frontmatter {
  data: unknown;
  matter: string;
}

const isUnquoted = (value: unknown): value is number | boolean =>
  typeof value === "number" || typeof value === "boolean";

/** Put before a number or `true`/`false`, so YAML reads it as text. A private character. */
const MARK = "\uE000";
const MARKED = /(?<=^|[\s[{,:])(?=[-+]?\.?\d|[-+]?\.(?:inf|nan)|true|false)/gimu;

/** The text of single values, found by the list or map that holds them and their place in it. */
export class Spelling {
  private texts: Map<object, Map<string, string>> | null = null;

  constructor(private readonly frontmatter: Frontmatter) {}

  /** The text of `holder[key]`, or null when it isn't text, a number or `true`/`false`. */
  text(holder: object, key: string | number): string | null {
    const value: unknown = Object.getOwnPropertyDescriptor(holder, key)?.value;
    if (typeof value === "string") return value;
    if (!isUnquoted(value)) return null;
    this.texts ??= this.read();
    return this.texts.get(holder)?.get(String(key)) ?? String(value);
  }

  /** `holder[key]` for a message: its text, or words for a value that has none. */
  shown(holder: object, key: string | number): string {
    const text = this.text(holder, key);
    if (text !== null) return text;
    const value: unknown = Object.getOwnPropertyDescriptor(holder, key)?.value;
    if (value === undefined || value === null) return "nothing";
    return Array.isArray(value) ? "a list" : "a group of settings";
  }

  /** The setting `key` in a message: "the type `size`", or "a list as its type". */
  setting(holder: object, key: string): string {
    const text = this.text(holder, key);
    return text === null ? `${this.shown(holder, key)} as its ${key}` : `the ${key} \`${text}\``;
  }

  /** Reads the frontmatter again with each number and `true`/`false` marked, beside its data. */
  private read(): Map<object, Map<string, string>> {
    const texts = new Map<object, Map<string, string>>();
    const { data, matter } = this.frontmatter;
    const unmarked = (text: string) => text.replaceAll(MARK, "");
    /** An alias gives the same list or map again, so each is read once. */
    const beside = (read: unknown, marked: unknown) => {
      const lists = Array.isArray(read) && Array.isArray(marked);
      if (!lists && !(isPlainObject(read) && isPlainObject(marked))) return;
      if (texts.has(read)) return;
      const own = new Map<string, string>();
      texts.set(read, own);
      const values = new Map(Object.entries(read));
      for (const [markedKey, written] of Object.entries(marked)) {
        const key = unmarked(markedKey);
        const value = values.get(key);
        if (isUnquoted(value) && typeof written === "string") own.set(key, unmarked(written));
        else beside(value, written);
      }
    };
    try {
      beside(data, parseFrontmatter(`---\n${matter.replace(MARKED, MARK)}\n---\n`).data);
    } catch {
      // A value with a tag, such as `!!int 3`, can't be marked: numbers show as YAML reads them.
    }
    return texts;
  }
}
