import { frontmatterBounds } from "./frontmatter-bounds.js";
import { headFrom } from "./page-head-cache.js";

/** Nido's own block in the frontmatter, such as the page's ID. */
const NIDO_BLOCK = /^nido:.*(?:\r?\n(?:[ \t]+.*|(?=\r?\n)))*/mu;

export type TextParts = {
  /** A frontmatter title alone doesn't identify a page. */
  title: string | null;
  properties: string;
  body: string;
};

/** Keep properties out of snippets and internal metadata out of search. */
export function textParts(text: string): TextParts {
  const { title } = headFrom(text, true);
  const bounds = frontmatterBounds(text);
  if (!bounds) return { title, properties: "", body: text };
  // Keep the value but drop the property name so "title" doesn't match every page.
  const properties = text
    .slice(0, bounds.closingAt)
    .replace(NIDO_BLOCK, "")
    .replace(/^title[ \t]*:/mu, "");
  return { title, properties, body: text.slice(bounds.bodyStart) };
}
