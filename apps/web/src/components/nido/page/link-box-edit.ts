import type { Mark, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { getMarkRange } from "@tiptap/react";
import type { LinkRange } from "./link-tint";
import { allowed } from "./page-link-popup";

/** Where the Link box writes: the text it links, and the link already there, if any. */
export type LinkBoxPlace = {
  /** The text the link goes on; empty with nothing selected, where the box's text goes in. */
  range: { from: number; to: number };
  /** The link the box changes, or null for a new one. */
  link: LinkRange | null;
  /** Whether the box asks for the link's text too: nothing is selected and no link is there. */
  withText: boolean;
};

/** Whether a link can go at `$at`: in a block that takes text with links, not in inline code. */
export function linkable(state: EditorState, $at: ResolvedPos): boolean {
  const { nidoLink, code } = state.schema.marks;
  if (!nidoLink || !$at.parent.inlineContent || !$at.parent.type.allowsMarkType(nidoLink)) {
    return false;
  }
  return !code || !code.isInSet($at.marks());
}

/** The link mark's range around `$at`, if a link is there. */
function linkAround(state: EditorState, $at: ResolvedPos): { from: number; to: number } | null {
  const type = state.schema.marks.nidoLink;
  return type ? (getMarkRange($at, type) ?? null) : null;
}

/**
 * Null where no link can go, such as in code or where the Page can't be typed in. Otherwise a
 * selected wiki link, or the link the whole selection lies in, is edited. Selected text gets a new
 * link, and at a bare cursor the box asks for the text too.
 */
export function linkBoxAt(state: EditorState): LinkBoxPlace | null {
  const place = placeAt(state);
  if (place === null) return null;
  // Where the Page can't write a link, such as a table Core can't save, no box opens.
  const trial = applyLinkBox(state, { ...place, href: "https://example.com", text: null });
  return trial.docChanged && allowed(state, trial) ? place : null;
}

/** Where a link would go for `state`'s selection, before asking the Page whether it may. */
function placeAt(state: EditorState): LinkBoxPlace | null {
  const { selection, schema } = state;
  if (selection instanceof NodeSelection) {
    if (selection.node.type.name !== "nidoWikiLink") return null;
    const { from, to } = selection;
    return { range: { from, to }, link: { from, to, wiki: true }, withText: false };
  }
  const { $from, $to, from, to } = selection;
  if (!linkable(state, $from) || !linkable(state, $to)) return null;
  const code = schema.marks.code;
  if (code && from < to && state.doc.rangeHasMark(from, to, code)) return null;
  const around = linkAround(state, $from);
  if (around && around.from <= from && to <= around.to) {
    return { range: around, link: { ...around, wiki: false }, withText: false };
  }
  return { range: { from, to }, link: null, withText: from === to };
}

/** A title kept when a link's address changes: the one written for readers, not a Page's ID. */
function keptTitle(old: Mark | undefined): { title: unknown; rawTitle: unknown } {
  const raw: unknown = old?.attrs.rawTitle;
  if (typeof raw === "string" && raw.startsWith("nido:")) return { title: null, rawTitle: null };
  return { title: old?.attrs.title ?? null, rawTitle: raw ?? null };
}

/** A Page picked in the Page search: its name, where it is, and where its link opens. */
export type PickedPage = {
  name: string;
  path: string;
  id: string;
  /** The Page's public address and the router's, as a link to it has them (`PageLinks`). */
  address: string;
  route: string;
};

/** A link to write: `href` as written in the Page, and with `page` the Page it goes to. */
export type PageLinkWrite = { href: string; page?: PickedPage };

/**
 * A link to a Page keeps the Page's ID in a title that's never shown (`nido:<id>`). A web link
 * keeps the title `old` had for readers.
 */
function linkAttrs({ href, page }: PageLinkWrite, old: Mark | undefined) {
  if (page === undefined) return { kind: "external", href, ...keptTitle(old) };
  return {
    kind: "item",
    href: page.address,
    route: page.route,
    path: page.path,
    itemId: page.id,
    title: null,
    rawHref: href,
    rawTitle: `nido:${page.id}`,
  };
}

/**
 * Replaces the `[[` or `@` and the letters after it, at `range`, with a link showing the Page's
 * name. The cursor goes after it.
 */
export function pageLinkAt(
  state: EditorState,
  range: { from: number; to: number },
  write: Required<PageLinkWrite>,
): Transaction {
  const { tr, schema } = state;
  const type = schema.marks.nidoLink;
  if (!type) return tr;
  const marks = state.doc
    .resolve(range.from)
    .marks()
    .filter((mark) => mark.type !== type);
  const link = type.create(linkAttrs(write, undefined));
  tr.replaceWith(range.from, range.to, schema.text(write.page.name, [...marks, link]));
  return cursorAfter(state, tr, range, range.from + write.page.name.length);
}

/**
 * Puts the cursor after the link, at `end`, unless it left `range` while the Page was getting its
 * ID. Then it stays where it went.
 */
function cursorAfter(
  state: EditorState,
  tr: Transaction,
  range: { from: number; to: number },
  end: number,
): Transaction {
  const { from, to } = state.selection;
  if (from < range.from || to > range.to) return tr;
  return tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView();
}

/**
 * Writes the link on the text at `range`. With nothing selected it first puts in `text`, or the
 * Page's name or the address when `text` is empty. A link already there keeps its text and a title
 * written for readers. A wiki link becomes the text it showed. The cursor goes after the link.
 */
export function applyLinkBox(
  state: EditorState,
  {
    range,
    link,
    href,
    page,
    text,
  }: Omit<LinkBoxPlace, "withText"> & PageLinkWrite & { text: string | null },
): Transaction {
  const { tr, schema } = state;
  const type = schema.marks.nidoLink;
  if (!type) return tr;
  let { from, to } = range;
  let old: Mark | undefined;
  if (link?.wiki) {
    const node = state.doc.nodeAt(link.from);
    if (node?.type.name !== "nidoWikiLink") return tr;
    const label = typeof node.attrs.label === "string" ? node.attrs.label : "";
    const shown = label === "" ? href : label;
    tr.replaceWith(link.from, link.to, schema.text(shown, node.marks));
    from = link.from;
    to = link.from + shown.length;
  } else if (link) {
    old = state.doc
      .resolve(link.from + 1)
      .marks()
      .find((mark) => mark.type === type);
  } else if (from === to) {
    const words = text?.trim() || (page?.name ?? href);
    const marks = state.doc
      .resolve(from)
      .marks()
      .filter((mark) => mark.type !== type);
    tr.insert(from, schema.text(words, marks));
    to = from + words.length;
  }
  tr.removeMark(from, to, type);
  tr.addMark(from, to, type.create(linkAttrs({ href, page }, old)));
  return cursorAfter(state, tr, range, to);
}
