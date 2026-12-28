/** TODO(codex): a shape on the screen, in whole CSS pixels: left, top, width, height, corner radius. */
export type Shape = [x: number, y: number, width: number, height: number, radius: number];

/** TODO(codex): what a panel is filled with: the sidebar's color, the page's, or a dividing line. */
export type PanelFill = 0 | 1 | 2;
export type Panel = [fill: PanelFill, x: number, y: number, width: number, height: number];

const SIDEBAR = 0;
const PAGE = 1;
const LINE = 2;

/** TODO(codex): more shapes than a screen needs, so a huge page can't make the save slow. */
const MOST_SHAPES = 400;
/** TODO(codex): the height of a line's bar, as a share of its letters' size. */
const BAR_SHARE = 0.7;
/** Words closer than this, such as a link and the text around it, are one bar. */
const WORD_GAP = 8;
const SHORTEST_LINE = 100;

type Area = { left: number; top: number; right: number; bottom: number };
/** Where an element's content can show, and how far it moves once its scrollers are at the top. */
type Place = { clip: Area; dx: number; dy: number; scrolls: boolean };

const within = (area: Area, clip: Area): Area => ({
  left: Math.max(area.left, clip.left),
  top: Math.max(area.top, clip.top),
  right: Math.min(area.right, clip.right),
  bottom: Math.min(area.bottom, clip.bottom),
});
const isEmpty = (area: Area) => area.right - area.left < 2 || area.bottom - area.top < 2;
const moved = (area: Area, { dx, dy }: Pick<Place, "dx" | "dy">): Area => ({
  left: area.left + dx,
  top: area.top + dy,
  right: area.right + dx,
  bottom: area.bottom + dy,
});
const isClear = (color: string) =>
  color === "transparent" || /^rgba\(.*, 0\)$/.test(color) || /\/ 0\)$/.test(color);

/**
 * TODO(codex): the shapes of what `screen` shows: a bar for each line of text and a box for each
 * icon and picture. It gives only where they are and how large, never what they say. Scrolled
 * parts are measured as if at their top, where they open after a reload, except those marked
 * `data-starts-at-end`. `panels` are the panels' areas and the lines between them.
 */
export function outlineOf(screen: HTMLElement): { panels: Panel[]; shapes: Shape[] } {
  const window = screen.ownerDocument.defaultView!;
  const view: Area = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const panels = panelsOf(screen, view);
  const bars: Area[] = [];
  const boxes: Shape[] = [];
  const range = screen.ownerDocument.createRange();
  const pen = screen.ownerDocument.createElement("canvas").getContext("2d");
  /** The bar of one line of text, its letters `size` high. */
  const addBar = (line: Area, size: number, clip: Area) => {
    const middle = (line.top + line.bottom) / 2;
    const half = (size * BAR_SHARE) / 2;
    const bar = within({ ...line, top: middle - half, bottom: middle + half }, clip);
    if (!isEmpty(bar) && bars.length < MOST_SHAPES) bars.push(bar);
  };

  const visit = (element: Element, place: Place) => {
    if (bars.length + boxes.length >= MOST_SHAPES) return;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;
    const box = moved(element.getBoundingClientRect(), place);
    const shown = within(box, place.clip);
    // An element with no box of its own, such as `display: contents`, can still hold some that do.
    const hasBox = box.right > box.left && box.bottom > box.top;
    if (hasBox && isEmpty(shown)) return;

    if (element.matches("svg, img, canvas, video, iframe, object, embed")) {
      if (hasBox) {
        const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 4, 16);
        // A file icon's picture is larger than its icon: the rest of it is empty.
        const icon = moved(element.parentElement!.getBoundingClientRect(), place);
        const cut = style.position === "absolute" ? within(shown, icon) : shown;
        boxes.push(shapeOf(isEmpty(cut) ? shown : cut, radius));
      }
      return;
    }
    if (element.matches("textarea, input:not([type]), input[type=text], input[type=search]")) {
      const field = element as HTMLInputElement | HTMLTextAreaElement;
      if (!pen || !hasBox) return;
      // A field's text has no lines to ask for, so it's measured. Only the width is kept.
      pen.font = style.font;
      pen.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
      const width = pen.measureText(field.value || field.placeholder).width;
      const room = {
        left: box.left + parseFloat(style.paddingLeft),
        right: box.right - parseFloat(style.paddingRight),
      };
      const size = parseFloat(style.fontSize);
      const lines = Math.max(
        1,
        Math.round((box.bottom - box.top) / (parseFloat(style.lineHeight) || size * 1.5)),
      );
      const height = (box.bottom - box.top) / lines;
      for (let line = 0; line < lines; line++) {
        const top = box.top + line * height;
        const left = width - line * (room.right - room.left);
        const right = Math.min(room.right, room.left + left);
        addBar({ left: room.left, right, top, bottom: top + height }, size, shown);
      }
      return;
    }
    if (!place.scrolls) panels.push(...linesOf(box, place.clip, style));

    let inside = place;
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      const atEnd = element.hasAttribute("data-starts-at-end");
      inside = {
        clip: shown,
        dx: place.dx + (atEnd ? 0 : element.scrollLeft),
        dy: place.dy + (atEnd ? 0 : element.scrollTop),
        scrolls: place.scrolls || element.scrollHeight > element.clientHeight + 1,
      };
    }
    for (const child of element.childNodes) {
      if (child.nodeType === 1) visit(child as Element, inside);
      else if (child.nodeType === 3 && /\S/.test((child as Text).data)) {
        range.selectNodeContents(child);
        for (const line of range.getClientRects()) {
          addBar(moved(line, inside), parseFloat(style.fontSize), inside.clip);
        }
      }
    }
  };
  visit(screen, { clip: view, dx: 0, dy: 0, scrolls: false });
  return { panels, shapes: [...boxes, ...joined(bars).map((bar) => shapeOf(bar, 4))] };
}

/** TODO(codex): widths go to the nearest 4 pixels, since a bar only has to look like its line. */
function shapeOf({ left, top, right, bottom }: Area, radius: number): Shape {
  const width = Math.max(4, Math.round((right - left) / 4) * 4);
  return [
    Math.round(left),
    Math.round(top),
    width,
    Math.max(2, Math.round(bottom - top)),
    Math.round(radius),
  ];
}

/** One bar for the pieces of each line, however many links or bold words it's made of. */
function joined(bars: Area[]): Area[] {
  const lines: Area[] = [];
  for (const bar of bars) {
    const last = lines.at(-1);
    const sameLine = last && Math.abs(last.top + last.bottom - bar.top - bar.bottom) < 6;
    if (sameLine && bar.left >= last.left && bar.left - last.right < WORD_GAP) {
      last.right = Math.max(last.right, bar.right);
      last.top = Math.min(last.top, bar.top);
      last.bottom = Math.max(last.bottom, bar.bottom);
    } else lines.push({ ...bar });
  }
  return lines;
}

function panelsOf(screen: HTMLElement, view: Area): Panel[] {
  const panel = (selector: string, fill: PanelFill): Panel[] => {
    const element = screen.querySelector(selector);
    if (!element) return [];
    const area = within(element.getBoundingClientRect(), view);
    return isEmpty(area) ? [] : [filled(fill, area)];
  };
  return [
    ...panel('[data-panel="left"]', SIDEBAR),
    ...panel('[data-panel="main"] > [role="tabpanel"]', PAGE),
    ...panel('[data-panel="right"]', PAGE),
  ];
}

const filled = (fill: PanelFill, { left, top, right, bottom }: Area): Panel => [
  fill,
  Math.round(left),
  Math.round(top),
  Math.round(right - left),
  Math.round(bottom - top),
];

/** An element's straight borders that are long enough to divide the screen. */
function linesOf(box: Area, clip: Area, style: CSSStyleDeclaration): Panel[] {
  const { left, top, right, bottom } = box;
  const lines: Panel[] = [];
  const add = (width: string, color: string, area: (size: number) => Area) => {
    const size = Math.round(parseFloat(width) || 0);
    if (size === 0 || isClear(color)) return;
    const line = area(size);
    if (Math.max(line.right - line.left, line.bottom - line.top) < SHORTEST_LINE) return;
    const shown = within(line, clip);
    if (shown.right > shown.left && shown.bottom > shown.top) lines.push(filled(LINE, shown));
  };
  if (parseFloat(style.borderTopLeftRadius) > 0) return lines;
  add(style.borderTopWidth, style.borderTopColor, (size) => ({ ...box, bottom: top + size }));
  add(style.borderBottomWidth, style.borderBottomColor, (size) => ({ ...box, top: bottom - size }));
  add(style.borderLeftWidth, style.borderLeftColor, (size) => ({ ...box, right: left + size }));
  add(style.borderRightWidth, style.borderRightColor, (size) => ({ ...box, left: right - size }));
  return lines;
}
