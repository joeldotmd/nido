/** Derive page titles and bodies from the selected blocks. */

import type { NewPagesChoice, PageBlock, PageInline } from "../content-contract.js";
import { nameFromTitle, type PageNaming } from "../page-names.js";
import { readDocument, type StartDocument } from "../page-edit/start-document.js";
import type { MarkdownSourceParser } from "../markdown/markdown-parser.js";
import { definitionsIn, shownByReference, type Definition } from "./definitions.js";
import type { SelectedRun } from "./selected-run.js";
import { definitionsFor, textBetween, textOf, type TakenRun } from "./taken-run.js";

export type NewPage = {
  /** Null if the selection has no usable title. */
  title: string | null;
  content: TakenRun;
  /** Whether the page comes from a checked to-do. */
  done: boolean;
};

/** Maximum title length before the ellipsis. Prefer a word boundary when shortening a line. */
const MAX_TITLE_LENGTH = 70;

type FirstLine = {
  title: string | null;
  /** Keep the original line in the body when the title alone would lose content. */
  stays: boolean;
  /** Where the text after the line starts, or null when nothing follows it. */
  next: number | null;
};

function cutAtWord(line: string): string {
  if (line.length <= MAX_TITLE_LENGTH) return line;
  const start = line.slice(0, MAX_TITLE_LENGTH + 1);
  const space = start.lastIndexOf(" ");
  // If the first word is too long, shorten it without splitting a surrogate pair.
  const kept = space > 0 ? start.slice(0, space) : start.slice(0, MAX_TITLE_LENGTH);
  return `${kept.replace(/[\uD800-\uDBFF]$/u, "").trimEnd()}…`;
}

type Reading = {
  document: StartDocument;
  parser: MarkdownSourceParser;
  /** Use the Nest's naming settings to check whether the title produces a nonempty folder name. */
  naming?: PageNaming;
};

/** The first line of a block's text, without formatting. Only a hard break ends a line. */
function firstLine(inline: PageInline[], { document, naming }: Reading): FirstLine {
  const { text } = document;
  const defined = definitionsIn(document);
  let line = "";
  let stays = false;
  let next: number | null = null;
  /** Append text up to the first hard break. Return true if a break was found. */
  const add = (items: PageInline[], top: boolean): boolean => {
    for (const item of items) {
      switch (item.type) {
        case "break":
          next = item.range.end;
          // Keep the full line so formatting that spans the break retains its opening marks.
          if (!top) stays = true;
          return true;
        case "text": {
          const shown = shownByReference(item, text, defined);
          if (shown !== null) stays = true;
          line += shown ?? item.value;
          break;
        }
        case "code":
          line += item.value;
          break;
        case "link":
          stays = true;
          if (add(item.children, false)) return true;
          break;
        case "wiki-link":
          stays = true;
          line += item.label ?? item.target.split("#")[0]!.replace(/\/+$/u, "").split("/").at(-1)!;
          break;
        case "image":
        case "html":
          stays = true;
          break;
        default:
          if (add(item.children, false)) return true;
      }
    }
    return false;
  };
  add(inline, true);
  const whole = line.replace(/\s+/gu, " ").trim();
  const title = cutAtWord(whole);
  if (nameFromTitle(title, naming) === null) return { title: null, stays: true, next };
  const after = inline.at(-1)?.range.end ?? 0;
  const rest = next !== null && text.slice(next, after).trim() !== "" ? next : null;
  return { title, stays: stays || title !== whole, next: rest };
}

type Opened = { title: string | null; text: string; done: boolean };

/** Return the text only if it still parses as a single paragraph. */
function asParagraph(text: string, parser: MarkdownSourceParser): string | null {
  const { blocks } = readDocument(text, parser);
  return blocks.length === 1 && blocks[0]!.data.type === "paragraph" ? text : null;
}

/**
 * Extract a title and body from inline text. Keep `whole` as the body if removing the first line
 * would lose content or change the Markdown structure.
 */
function openInline(inline: PageInline[], reading: Reading, whole: string): Omit<Opened, "done"> {
  const { document, parser } = reading;
  const { title, stays, next } = firstLine(inline, reading);
  if (stays) return { title, text: whole };
  if (next === null) return { title, text: "" };
  const rest = textBetween(document, next, inline.at(-1)!.range.end).trim();
  return { title, text: asParagraph(rest, parser) ?? whole };
}

const inlineText = (inline: PageInline[], document: StartDocument) =>
  inline.length === 0
    ? ""
    : textBetween(document, inline[0]!.range.start, inline.at(-1)!.range.end).trim();

const joined = (...texts: string[]) => texts.filter((text) => text !== "").join("\n\n");

/** Use the nearest preceding heading as the title for a table. */
function headingAbove(block: PageBlock, reading: Reading): string | null {
  const above = [...reading.document.byKey.values()].filter(
    ({ data, range }) => data.type === "heading" && range.start < block.range.start,
  );
  const data = above.at(-1)?.data;
  return data?.type === "heading" ? firstLine(data.inline, reading).title : null;
}

/** Split a block into a page title and body according to its type. */
function open(block: PageBlock, reading: Reading): Opened {
  const { document } = reading;
  const { data, children } = block;
  const whole = () => textOf([block], document);
  switch (data.type) {
    case "paragraph":
    case "heading":
      return { ...openInline(data.inline, reading, whole()), done: false };
    case "list-item": {
      const own = openInline(data.inline, reading, inlineText(data.inline, document));
      const text = joined(own.text, textOf(children, document));
      return { title: own.title, text, done: data.checked === true };
    }
    case "list": {
      const [item] = children;
      if (item === undefined) return { title: null, text: whole(), done: false };
      const opened = open(item, reading);
      return children.length === 1 ? opened : { title: opened.title, text: whole(), done: false };
    }
    case "callout": {
      if (data.title.length > 0) {
        const own = openInline(data.title, reading, inlineText(data.title, document));
        const text = joined(own.text, textOf(children, document));
        return { title: own.title, text, done: false };
      }
      const [first, ...others] = children;
      if (first === undefined) return { title: null, text: "", done: false };
      const { title, text } = open(first, reading);
      return { title, text: joined(text, textOf(others, document)), done: false };
    }
    case "quote": {
      const [first] = children;
      const title = first === undefined ? null : open(first, reading).title;
      return { title, text: whole(), done: false };
    }
    case "table":
      return { title: headingAbove(block, reading), text: whole(), done: false };
    default:
      return { title: null, text: whole(), done: false };
  }
}

function pageOf(blocks: PageBlock[], loose: Definition[], reading: Reading): NewPage {
  const { document } = reading;
  const definitions = definitionsFor(blocks, document, loose);
  const [first, ...others] = blocks;
  if (first === undefined) return { title: null, content: { text: "", definitions }, done: false };
  const opened = open(first, reading);
  // Keep all selected list items in the body, including the first item that supplied the title.
  const isList = first.data.type === "list-item" && others.length > 0;
  const text = isList ? textOf(blocks, document) : joined(opened.text, textOf(others, document));
  return { title: opened.title, content: { text, definitions }, done: opened.done && !isList };
}

/**
 * Build one page for the selection or one per block, preserving the original order. Loose definitions
 * go in the last page.
 */
export function newPagesFrom(
  { blocks, loose }: SelectedRun,
  document: StartDocument,
  choice: NewPagesChoice,
  parser: MarkdownSourceParser,
  naming?: PageNaming,
): NewPage[] {
  const groups = choice === "each" && blocks.length > 0 ? blocks.map((block) => [block]) : [blocks];
  return groups.map((group, index) =>
    pageOf(group, index === groups.length - 1 ? loose : [], { document, parser, naming }),
  );
}
