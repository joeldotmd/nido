import type { Piece, Span } from "./shown-matches";

type Box = { left: number; top: number; right: number; bottom: number };

/** Find the nearest ancestor within `row` that clips or scrolls `node`, such as a code block. */
function cutBy(node: Text, row: Element): Element | null {
  for (let at = node.parentElement; at && row.contains(at); at = at.parentElement) {
    const wider = at.scrollWidth > at.clientWidth || at.scrollHeight > at.clientHeight;
    if (wider && at.clientWidth > 0 && getComputedStyle(at).overflow !== "visible") return at;
  }
  return null;
}

/** Return one box per line of text in the range from `from` to `to`. */
function boxesOf(row: Element, pieces: readonly Piece[], { from, to }: Span, reveal: boolean) {
  const lines: Box[] = [];
  for (const { node, from: start } of pieces) {
    const [first, last] = [Math.max(from - start, 0), Math.min(to - start, node.length)];
    if (first >= last) continue;
    const range = document.createRange();
    range.setStart(node, first);
    range.setEnd(node, last);
    const cut = cutBy(node, row);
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

/**
 * Build marks for one row in `layer`. Give the current match priority where matches overlap
 * so no area gets colored twice. With `reveal`, scroll code sideways to show the current match.
 */
export function markRow(
  layer: Element,
  row: Element,
  { shown, pieces, spans }: { shown: string; pieces: Piece[]; spans: readonly (Span | null)[] },
  current: Span | null,
  reveal: boolean,
): { marks: HTMLElement[]; currentBox: Box | null } {
  const kinds = new Uint8Array(shown.length);
  for (const span of spans) if (span) kinds.fill(1, span.from, span.to);
  if (current) kinds.fill(2, current.from, current.to);
  const marks: HTMLElement[] = [];
  let currentBox: Box | null = null;
  let origin: DOMRect | null = null;
  const ends = new Set(spans.map((span) => span?.to));
  for (let from = kinds.findIndex((kind) => kind > 0); from !== -1 && from < kinds.length;) {
    const kind = kinds[from];
    let to = from + 1;
    while (to < kinds.length && kinds[to] === kind && !(ends.has(to) && kind === 1)) to += 1;
    if (kind) {
      const boxes = boxesOf(row, pieces, { from, to }, reveal && kind === 2);
      if (kind === 2) currentBox ??= boxes[0] ?? null;
      for (const box of boxes) {
        origin ??= layer.getBoundingClientRect();
        const mark = document.createElement("span");
        mark.dataset.findMatch = kind === 2 ? "current" : "other";
        mark.className = "nido-find-mark";
        mark.style.left = `${box.left - origin.left}px`;
        mark.style.top = `${box.top - origin.top}px`;
        mark.style.width = `${box.right - box.left}px`;
        mark.style.height = `${box.bottom - box.top}px`;
        marks.push(mark);
      }
    }
    from = to;
  }
  return { marks, currentBox };
}
