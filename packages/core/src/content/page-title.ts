// A page in folder form has a title, and so does a Markdown file in a Collection's folder, which is
// one of its items. Any other standalone Markdown file has none, even with a `title:` of its own.

import { replaceControlCharacters } from "../utils/control-characters.js";

// A top-level `title:` line with a plain value, without a trailing comment.
const TITLE_LINE = /^title:[ \t]+([^\s#][^\r\n]*?)(?:[ \t]+#[^\r\n]*)?[ \t]*\r?$/mu;

/**
 * Return null for empty titles. Use source spelling for YAML numbers and booleans. Replace control
 * characters with spaces for safe single-line display.
 */
export function savedTitle(data: unknown, frontmatter: string): string | null {
  if (typeof data !== "object" || data === null || !("title" in data)) return null;
  const { title } = data;
  let text: string | null = null;
  if (typeof title === "string") text = title;
  else if (typeof title === "number" || typeof title === "boolean") {
    text = TITLE_LINE.exec(frontmatter)?.[1] ?? String(title);
  }
  return (text === null ? "" : replaceControlCharacters(text)).trim() || null;
}

/**
 * Dashes and underscores become spaces and each word gets a capital, unless it has one inside, such
 * as `iOS`. `v1.2-plan` reads "V1.2 Plan". Reading never writes the title to the file.
 */
export function titleFromName(name: string): string {
  const words = name.split(/[-_\s]+/u).filter((word) => word !== "");
  if (words.length === 0) return name;
  return words
    .map((word) =>
      /\p{Lu}/u.test(word.slice(1))
        ? word
        : word.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()),
    )
    .join(" ");
}
