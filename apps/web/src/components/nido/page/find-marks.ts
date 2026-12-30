import { textMatches } from "@nido/chats/client";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";
import { caretUnread } from "./code-view";
import { blockElement, positionOf } from "./kept-scroll-place";
import { scrollerOf } from "./pair-scroll";

type Match = { from: number; to: number };

type Found = {
  matches: readonly Match[];
  /** Index of the current match, or -1 if none is current. */
  current: number;
  /** Highlight all matches in this range, even as the viewport moves within it. */
  near: Match;
  marks: DecorationSet;
};

const NOTHING: Found = {
  matches: [],
  current: -1,
  near: { from: 0, to: 0 },
  marks: DecorationSet.empty,
};

/** Extend highlights by `DRAWN` viewport heights on each side. Redraw when fewer than `NEAR` remain. */
const NEAR = 0.5;
const DRAWN = 1.5;

const key = new PluginKey<Found>("nidoFindMarks");

const NOT_TEXT = "\ufffc";

/** Search wiki link labels and inline HTML, but skip image descriptions. */
function pieceText({ type, attrs }: ProseMirrorNode): string {
  if (type.name === "hardBreak") return "\n";
  const shown: unknown =
    type.name === "nidoWikiLink" ? attrs.label : type.name === "nidoHtml" ? attrs.source : null;
  // Use a placeholder so text on either side of an image never joins into one word.
  return typeof shown === "string" ? shown : NOT_TEXT;
}

/**
 * Use the text shown for wiki links and inline HTML in the search field.
 * Skip selections over 100 characters or with a line break or an image.
 */
export function pickedText({ doc, selection: { from, to } }: EditorState): string {
  if (to - from > 100) return "";
  const picked = doc.textBetween(from, to, "\n", pieceText);
  return picked.trim() === "" || picked.length > 100 || /[\n\ufffc]/.test(picked) ? "" : picked;
}

/** Replace line breaks and nonbreaking spaces with spaces to preserve character offsets. */
const spaced = (text: string) => text.replace(/[\n\u00a0]/g, " ");

/** A match can span formatting changes and links within a block. */
function matchesInBlock(block: ProseMirrorNode, start: number, words: string): Match[] {
  let text = "";
  const parts: { at: number; end: number; from: number; whole: boolean }[] = [];
  block.forEach((node, offset) => {
    const at = text.length;
    text += node.isText ? (node.text ?? "") : pieceText(node);
    parts.push({ at, end: text.length, from: start + offset, whole: !node.isText });
  });
  const found: Match[] = [];
  let first = 0;
  for (const { from, to } of textMatches(spaced(text), words)) {
    while ((parts[first]?.end ?? Infinity) <= from) first += 1;
    let last = first;
    while ((parts[last]?.end ?? Infinity) < to) last += 1;
    const [head, tail] = [parts[first], parts[last]];
    if (!head || !tail) continue;
    const match = {
      from: head.whole ? head.from : head.from + from - head.at,
      to: tail.whole ? tail.from + 1 : tail.from + to - tail.at,
    };
    // A wiki link is a single node. Highlight and count it once even if its label matches twice.
    if (match.from >= (found.at(-1)?.to ?? 0)) found.push(match);
  }
  return found;
}

/** Every match of `words` in the page's text, in order. */
export function pageMatches(doc: ProseMirrorNode, words: string): Match[] {
  const wanted = spaced(words);
  if (wanted === "") return [];
  const found: Match[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    found.push(...matchesInBlock(node, position + 1, wanted));
    return false;
  });
  return found;
}

/** Always highlight the current match so we can scroll to it, even when it’s far offscreen. */
function draw(doc: ProseMirrorNode, found: Omit<Found, "marks">): Found {
  const { matches, current, near } = found;
  const marks = matches.flatMap(({ from, to }, index) => {
    const isCurrent = index === current;
    if (!isCurrent && (to < near.from || from > near.to)) return [];
    const attributes = {
      class: "nido-page-match",
      ...(isCurrent ? { "data-find-match": "current" } : {}),
    };
    return [Decoration.inline(from, to, attributes)];
  });
  return { ...found, marks: DecorationSet.create(doc, marks) };
}

type Change = Partial<Omit<Found, "marks">> | null;

const setFound = (transaction: Transaction, change: Change) => transaction.setMeta(key, { change });

export const foundIn = (state: EditorState): Found => key.getState(state) ?? NOTHING;

/** Decorations leave the document unchanged, so search never triggers a save or adds an undo step. */
export const FindMarks = Extension.create({
  name: "nidoFindMarks",

  addProseMirrorPlugins: () => [
    new Plugin<Found>({
      key,
      state: {
        init: () => NOTHING,
        apply(transaction, found) {
          const meta = transaction.getMeta(key) as { change: Change } | undefined;
          const { doc, mapping } = transaction;
          if (meta) {
            const { change } = meta;
            return change === null ? NOTHING : draw(doc, { ...found, ...change });
          }
          if (!transaction.docChanged || found.matches.length === 0) return found;
          // Keep the marks on their words until typing pauses and the page is searched again.
          let current = -1;
          const matches: Match[] = [];
          found.matches.forEach((match, index) => {
            const from = mapping.map(match.from, 1);
            const to = mapping.map(match.to, -1);
            if (from >= to) return;
            // If the current match is gone, the next one takes its place.
            if (current === -1 && index >= found.current) current = matches.length;
            matches.push({ from, to });
          });
          const near = {
            from: mapping.map(found.near.from, -1),
            to: mapping.map(found.near.to, 1),
          };
          if (current === -1 && matches.length > 0) current = 0;
          return draw(doc, { matches, current, near });
        },
      },
      props: { decorations: (state) => foundIn(state).marks },
      view(view) {
        let frame = 0;
        const update = () => {
          frame = 0;
          const { matches, near } = foundIn(view.state);
          if (matches.length === 0) return;
          const seen = nearScreen(view, NEAR);
          if (seen.from >= near.from && seen.to <= near.to) return;
          // Redrawing too soon can interrupt composition or move the cursor back.
          if (view.composing || caretUnread(view)) return later();
          view.dispatch(setFound(view.state.tr, { near: nearScreen(view, DRAWN) }));
        };
        const later = () => {
          if (frame === 0) frame = requestAnimationFrame(update);
        };
        // Scroll events don't bubble. Capturing them covers whichever element scrolls the page.
        window.addEventListener("scroll", later, { capture: true, passive: true });
        window.addEventListener("resize", later);
        return {
          destroy() {
            cancelAnimationFrame(frame);
            window.removeEventListener("scroll", later, { capture: true });
            window.removeEventListener("resize", later);
          },
        };
      },
    }),
  ],
});

/** The page may scroll inside a panel or in the window itself. */
function screenOf(view: EditorView): { top: number; height: number } {
  const scroller = scrollerOf(view.dom);
  if (scroller === document.scrollingElement) {
    return { top: 0, height: window.innerHeight };
  }
  const { top, height } = scroller.getBoundingClientRect();
  return { top, height };
}

/** Return the first top-level block that ends at or below `y`, or the last block if none does. */
function blockAt(view: EditorView, y: number): number {
  const { doc } = view.state;
  const element = blockElement(view, doc);
  let low = 0;
  let high = doc.childCount - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((element(middle)?.getBoundingClientRect().bottom ?? 0) >= y) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** Include visible blocks and `screens` viewport heights above and below them. */
function nearScreen(view: EditorView, screens: number): Match {
  const { doc } = view.state;
  if (doc.childCount === 0) return { from: 0, to: 0 };
  const { top, height } = screenOf(view);
  const last = blockAt(view, top + height * (1 + screens));
  return {
    from: positionOf(doc, blockAt(view, top - height * screens)),
    to: positionOf(doc, last) + doc.child(last).nodeSize,
  };
}

/** Start at the first visible block, skipping any matches above the screen. */
function firstOnScreen(view: EditorView, matches: readonly Match[]): number {
  const { doc } = view.state;
  if (doc.childCount === 0) return 0;
  const edge = screenOf(view).top;
  const element = blockElement(view, doc);
  const low = blockAt(view, edge);
  const start = positionOf(doc, low);
  if ((element(low)?.getBoundingClientRect().top ?? edge) >= edge) return start;
  // The block starts above the screen. Skip its matches that are out of sight.
  const end = start + doc.child(low).nodeSize;
  const shown = matches.find(
    ({ from }) => from >= start && (from >= end || view.coordsAtPos(from).top >= edge),
  );
  return shown?.from ?? end;
}

/**
 * Pick the first match at or after `start`, wrapping to the beginning if needed.
 * Without `start`, use the current match if there is one. Otherwise, start at the top of the viewport.
 */
export function findInPage(view: EditorView, words: string, start?: number) {
  const { state } = view;
  const before = foundIn(state);
  const matches = pageMatches(state.doc, words);
  if (matches.length === 0) {
    view.dispatch(setFound(state.tr, words === "" ? null : { matches, current: -1 }));
    return;
  }
  const from = start ?? before.matches[before.current]?.from ?? firstOnScreen(view, matches);
  const next = matches.findIndex((match) => match.from >= from);
  view.dispatch(
    setFound(state.tr, { matches, current: Math.max(next, 0), near: nearScreen(view, DRAWN) }),
  );
}

/** Move to the next or previous match, wrapping at either end. */
export function stepMatch(view: EditorView, previous: boolean) {
  const { matches, current } = foundIn(view.state);
  if (matches.length === 0) return;
  const next = (current + (previous ? -1 : 1) + matches.length) % matches.length;
  view.dispatch(setFound(view.state.tr, { current: next }));
}

export function clearFound(view: EditorView) {
  view.dispatch(setFound(view.state.tr, null));
}

/**
 * Scroll without moving the text cursor. Blocks get their final height near the screen,
 * so scroll again after the browser lays them out.
 */
export function showCurrentMatch(view: EditorView, block: ScrollLogicalPosition = "center") {
  const scroll = () => {
    if (view.isDestroyed) return;
    view.dom
      .querySelector('.nido-page-match[data-find-match="current"]')
      ?.scrollIntoView({ block, inline: "nearest" });
  };
  scroll();
  requestAnimationFrame(() => {
    scroll();
    requestAnimationFrame(scroll);
  });
}
