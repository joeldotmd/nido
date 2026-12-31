/**
 * Core's Page writer for the browser, as `@nido/core/page-text`: a Page's text with edits written
 * into it, as a save writes them, for copying what's shown before it has saved. Everything it
 * reaches reads only the text it's given, never a file; `browser-entries.test.ts` keeps it that way.
 */

import { newPagesFrom } from "./block-move/new-pages.js";
import { selectRun } from "./block-move/selected-run.js";
import type { BlockRun, NewPagesChoice, PageEdit } from "./content-contract.js";
import { frontmatterBounds } from "./frontmatter-bounds.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { applyPageEdits } from "./page-edit/apply-page-edits.js";
import { readDocument } from "./page-edit/start-document.js";
import type { PageNaming } from "./page-names.js";

export { pageNamingFromSettings } from "./page-names.js";

/**
 * `text`, a Page's file after any BOM, with `edits` written in as a save would write them; null
 * when an edit can't be written. Keys and positions are those of the document read from `text`.
 */
export function textWithEdits(text: string, edits: PageEdit[]): string | null {
  const result = applyPageEdits(text, edits, { parser: mdastParser });
  return result.ok ? result.text : null;
}

/**
 * Preview the titles of pages a move would create. Use block keys from `text` and the same `naming`
 * settings as the move. Return `null` for each page without a usable title, or an empty array if
 * the selection doesn't exist.
 */
export function newPageTitles(
  text: string,
  blocks: BlockRun,
  choice: NewPagesChoice,
  naming?: PageNaming,
): (string | null)[] {
  const document = readDocument(text, mdastParser);
  const run = selectRun(document, blocks);
  if (run === null) return [];
  return newPagesFrom(run, document, choice, mdastParser, naming).map(({ title }) => title);
}

/** A Page's text without its properties: what follows the frontmatter and the blank lines after it. */
export function pageBody(text: string): string {
  const bounds = frontmatterBounds(text);
  return bounds === null ? text : text.slice(bounds.bodyStart).replace(/^(?:[ \t]*\r?\n)+/u, "");
}
