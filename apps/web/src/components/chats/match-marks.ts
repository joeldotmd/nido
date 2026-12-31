import type { Piece, ShownRow, Span } from "./shown-matches";

export type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The language name and these syntax colors can fall below 4.5:1 on search highlights.
 * Chat code blocks set syntax colors inline.
 */
const LOW_CONTRAST = [
  '[data-streamdown="code-block-header"]',
  ...["comment", "keyword", "operator", "link"].map((color) => `[style*="--syntax-${color})"]`),
].join();

/** Cache clipping ancestors for one draw. */
type Cuts = Map<Element, Element | null>;

/** Find the nearest ancestor within `row` that clips or scrolls `node`, such as a code block. */
function cutBy(node: Text, row: Element, cuts: Cuts): Element | null {
  const passed: Element[] = [];
  let cut: Element | null = null;
  for (let at = node.parentElement; at && row.contains(at); at = at.parentElement) {
    const known = cuts.get(at);
    if (known !== undefined) {
      cut = known;
      break;
    }
    passed.push(at);
    const wider = at.scrollWidth > at.clientWidth || at.scrollHeight > at.clientHeight;
    if (wider && at.clientWidth > 0 && getComputedStyle(at).overflow !== "visible") {
      cut = at;
      break;
    }
  }
  for (const element of passed) cuts.set(element, cut);
  return cut;
}

/** Return the first passing index or `length` if none pass. All later indices must also pass. */
export function firstWhere(length: number, passes: (index: number) => boolean): number {
  let [low, high] = [0, length];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (passes(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** Yield each text node and the range it contributes to the span. */
function* rangesOf(pieces: readonly Piece[], { from, to }: Span): Generator<[Text, Range]> {
  let at = firstWhere(pieces.length, (index) => {
    const piece = pieces[index];
    return piece !== undefined && piece.from + piece.node.length > from;
  });
  for (let piece = pieces[at]; piece && piece.from < to; piece = pieces[(at += 1)]) {
    const { node, from: start } = piece;
    const [first, last] = [Math.max(from - start, 0), Math.min(to - start, node.length)];
    if (first >= last) continue;
    const range = document.createRange();
    range.setStart(node, first);
    range.setEnd(node, last);
    yield [node, range];
  }
}

/** Where the span starts on the page. */
export function placeOf({ pieces }: ShownRow, span: Span): DOMRect | null {
  for (const [, range] of rangesOf(pieces, span)) return range.getBoundingClientRect();
  return null;
}

/**
 * Return one box per line in the span. With `reveal`, scroll code horizontally first.
 */
export function boxesOf(
  row: Element,
  { pieces }: ShownRow,
  span: Span,
  {
    reveal = false,
    cuts = new Map(),
    texts,
  }: { reveal?: boolean; cuts?: Cuts; texts?: Range[] } = {},
): Box[] {
  const lines: Box[] = [];
  for (const [node, range] of rangesOf(pieces, span)) {
    if (texts && node.parentElement?.closest(LOW_CONTRAST)) texts.push(range);
    const cut = cutBy(node, row, cuts);
    if (cut && reveal) {
      const [word, view] = [range.getBoundingClientRect(), cut.getBoundingClientRect()];
      if (word.left < view.left || word.right > view.right) {
        cut.scrollLeft += word.left - view.left - cut.clientWidth / 2;
      }
    }
    const view = cut?.getBoundingClientRect();
    for (const rect of range.getClientRects()) {
      const box = {
        left: Math.max(rect.left, view?.left ?? -Infinity),
        top: Math.max(rect.top, view?.top ?? -Infinity),
        right: Math.min(rect.right, view?.right ?? Infinity),
        bottom: Math.min(rect.bottom, view?.bottom ?? Infinity),
      };
      if (box.right <= box.left || box.bottom <= box.top) continue;
      const line = lines.at(-1);
      // Bold formatting and syntax colors can split a single word into adjacent boxes.
      const touches =
        line &&
        Math.abs(box.left - line.right) < 1 &&
        Math.min(box.bottom, line.bottom) - Math.max(box.top, line.top) > 0;
      if (touches) {
        line.right = box.right;
        line.top = Math.min(line.top, box.top);
        line.bottom = Math.max(line.bottom, box.bottom);
      } else lines.push(box);
    }
  }
  return lines;
}

/** A mark positioned relative to the layer’s origin. */
export type Mark = {
  kind: "current" | "other";
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * A long chat can have thousands of matches. Measure only those between `top` and `bottom`.
 * Where marks overlap, give the current match priority and color each area only once.
 */
export function markRow(
  origin: DOMRect,
  row: Element,
  found: ShownRow,
  current: Span | null,
  { top, bottom }: { top: number; bottom: number },
  texts?: Range[],
): Mark[] {
  const { ordered } = found;
  const rectOf = (index: number) => {
    const span = ordered[index];
    return span ? placeOf(found, span) : null;
  };
  const near = ordered.slice(
    firstWhere(ordered.length, (index) => (rectOf(index)?.bottom ?? 0) >= top),
    firstWhere(ordered.length, (index) => (rectOf(index)?.top ?? 0) > bottom),
  );
  const start = near[0]?.from ?? 0;
  const kinds = new Uint8Array(near.reduce((end, { to }) => Math.max(end, to), start) - start);
  for (const { from, to } of near) kinds.fill(1, from - start, to - start);
  if (current && current.to > start) {
    kinds.fill(2, Math.max(0, current.from - start), current.to - start);
  }
  const ends = new Set(near.map(({ to }) => to - start));
  const marks: Mark[] = [];
  const cuts: Cuts = new Map();
  for (let from = 0; from < kinds.length;) {
    const kind = kinds[from];
    let to = from + 1;
    while (to < kinds.length && kinds[to] === kind && !(ends.has(to) && kind === 1)) to += 1;
    for (const box of kind
      ? boxesOf(row, found, { from: from + start, to: to + start }, { cuts, texts })
      : []) {
      marks.push({
        kind: kind === 2 ? "current" : "other",
        left: box.left - origin.left,
        top: box.top - origin.top,
        width: box.right - box.left,
        height: box.bottom - box.top,
      });
    }
    from = to;
  }
  return marks;
}

const drawn = new WeakMap<Element, string>();

/** Chats share one highlight registry, so each chat must remove only its own ranges. */
const recolored = new WeakMap<Element, readonly Range[]>();

/** Search marks sit above the reply. A custom highlight can recolor just the matched text. */
function recolor(layer: Element, texts: readonly Range[]) {
  if (typeof Highlight === "undefined") return;
  const name = "nido-find-text";
  const words = CSS.highlights.get(name) ?? new Highlight();
  for (const range of recolored.get(layer) ?? []) words.delete(range);
  for (const range of texts) words.add(range);
  recolored.set(layer, texts);
  CSS.highlights.set(name, words);
}

export function clearMarks(layer: Element) {
  recolor(layer, []);
  layer.replaceChildren();
}

/** Skip the redraw if all marks are unchanged as the reply grows. */
export function drawMarks(
  layer: Element,
  marks: readonly Mark[],
  texts: readonly Range[] = [],
): void {
  recolor(layer, texts);
  const now = JSON.stringify(marks);
  if (drawn.get(layer) === now && layer.childElementCount === marks.length) return;
  drawn.set(layer, now);
  layer.replaceChildren(
    ...marks.map(({ kind, left, top, width, height }) => {
      const mark = document.createElement("span");
      mark.dataset.findMatch = kind;
      mark.className = "nido-find-mark";
      Object.assign(mark.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      return mark;
    }),
  );
}
