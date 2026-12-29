import { OUTLINE_ICONS } from "./outline-icons";

/** Position, dimensions, and corner radius in whole CSS pixels. */
type Clip = [x: number, y: number, width: number, height: number, radius: number];

/** Index into the sidebar, page, and divider colors in `index.html`, in that order. */
export type PanelFill = 0 | 1 | 2;
export type Panel = [fill: PanelFill, x: number, y: number, width: number, height: number];

const SIDEBAR = 0;
const PAGE = 1;
const LINE = 2;

/**
 * Boxes preserve container styles. Bars stand in for text, images, and unlisted icons. Icons refer
 * to the fixed set in `outline-icons.ts`.
 */
const BOX = 0;
const BAR = 1;
const ICON = 2;

/**
 * For a box, `value` indexes `looks`. For a bar, it gives the corner radius. For an icon, it
 * indexes `OUTLINE_ICONS` and `look` indexes `looks`. Other parts set `look` to zero.
 */
export type Part = [
  kind: typeof BOX | typeof BAR | typeof ICON,
  x: number,
  y: number,
  width: number,
  height: number,
  value: number,
  look: number,
];

/**
 * Save only these visual properties, in the order `index.html` reads them. Exclude properties that
 * can contain text or URLs.
 */
const LOOK_STYLES = [
  "backgroundColor",
  "borderRadius",
  "borderWidth",
  "borderStyle",
  "borderColor",
  "boxShadow",
  "color",
  "opacity",
] as const;
type LookStyle = (typeof LOOK_STYLES)[number];

/** Outline of the screen. It gives how things look and where they are, never what they say. */
export type Outline = {
  panels: Panel[];
  /** Store each distinct set of styles once and refer to it by index. */
  looks: string[][];
  /** Group consecutive parts with the same clipping area to preserve paint order. */
  groups: [clip: Clip, parts: Part[]][];
};

/** Limit how much of a large page the browser measures and saves. */
const MOST_PARTS = 1000;
/** Match the text bar height in `TextSkeleton` as a fraction of the font size. */
const BAR_SHARE = 0.75;
/** Use the smaller of 4px and the style template’s placeholder radius. */
const BAR_RADIUS = 4;
/** Merge nearby text runs into one bar so a link doesn’t split a line. */
const WORD_GAP = 8;
const SHORTEST_LINE = 100;
/** Skip isolated text too narrow to make a useful bar, such as a single period. */
const NARROWEST_TEXT = 8;
/** Match the menu chevron size on page labels in `globals.css`. */
const PICK_CHEVRON = 12;

type Area = { left: number; top: number; right: number; bottom: number };
/** The visible area and offsets used to measure content at its initial scroll position. */
type Place = {
  clip: Area;
  radius: number;
  dx: number;
  dy: number;
  /**
   * Offsets from outside the nearest scroll container. A sticky button keeps these offsets as the
   * list scrolls past it.
   */
  outer: { dx: number; dy: number };
  scrolls: boolean;
  opacity: number;
};

const within = (area: Area, clip: Area): Area => ({
  left: Math.max(area.left, clip.left),
  top: Math.max(area.top, clip.top),
  right: Math.min(area.right, clip.right),
  bottom: Math.min(area.bottom, clip.bottom),
});
const isEmpty = (area: Area) => area.right - area.left < 2 || area.bottom - area.top < 2;
const overlaps = (area: Area, clip: Area) =>
  area.left < clip.right &&
  area.right > clip.left &&
  area.top < clip.bottom &&
  area.bottom > clip.top;
const moved = (area: Area, { dx, dy }: Pick<Place, "dx" | "dy">): Area => ({
  left: area.left + dx,
  top: area.top + dy,
  right: area.right + dx,
  bottom: area.bottom + dy,
});
const isClear = (color: string) =>
  color === "" || color === "transparent" || /^rgba\(.*, 0\)$/.test(color) || /\/ 0\)$/.test(color);

/**
 * Measure the layout as it will appear on reload. Start at the top except for tab lists and
 * containers marked `data-starts-at-end`, which keep their scroll offsets. Save panels and dividers
 * separately so they can appear on other pages.
 */
export function outlineOf(screen: HTMLElement): Outline {
  const window = screen.ownerDocument.defaultView!;
  const view: Area = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const panels = panelsOf(screen, view);
  const looks: string[][] = [];
  const lookIndexes = new Map<string, number>();
  const groups: { place: Place; parts: Part[] }[] = [];
  let count = 0;
  /** Keep the last bar so nearby text on the same line can extend it. */
  let lastBar: { area: Area; part: Part; place: Place } | null = null;
  const range = screen.ownerDocument.createRange();
  const barRadius = Math.min(BAR_RADIUS, placeholderRadius(screen.ownerDocument));
  const pen = screen.ownerDocument.createElement("canvas").getContext("2d");

  /**
   * Build the canvas font from individual properties because the browser can return an empty
   * `style.font`.
   */
  const widthOf = (text: string, style: CSSStyleDeclaration): number => {
    if (!pen) return 0;
    pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    pen.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
    return pen.measureText(text).width;
  };
  const lookOf = (styles: Partial<Record<LookStyle, string>>): number => {
    const look = LOOK_STYLES.map((name) => styles[name] ?? "");
    const key = look.join("|");
    const known = lookIndexes.get(key);
    if (known !== undefined) return known;
    lookIndexes.set(key, looks.length);
    return looks.push(look) - 1;
  };
  const add = (place: Place, part: Part) => {
    count += 1;
    lastBar = null;
    const last = groups.at(-1);
    const { clip, radius } = place;
    if (last && last.place.clip === clip && last.place.radius === radius) last.parts.push(part);
    else groups.push({ place, parts: [part] });
  };
  const addBar = (place: Place, area: Area, radius: number) =>
    add(place, [BAR, ...barPlace(area), Math.round(radius), 0]);
  /** Center the bar on the text line and clip it to the visible area. */
  const addText = (line: Area, size: number, place: Place) => {
    const middle = (line.top + line.bottom) / 2;
    const half = (size * BAR_SHARE) / 2;
    const bar = within({ ...line, top: middle - half, bottom: middle + half }, place.clip);
    if (isEmpty(bar)) return;
    if (lastBar && lastBar.place.clip === place.clip && onSameLine(lastBar.area, bar)) {
      const area = {
        left: lastBar.area.left,
        top: Math.min(lastBar.area.top, bar.top),
        right: Math.max(lastBar.area.right, bar.right),
        bottom: Math.max(lastBar.area.bottom, bar.bottom),
      };
      lastBar.area = area;
      lastBar.part.splice(1, 4, ...barPlace(area));
      return;
    }
    if (bar.right - bar.left < NARROWEST_TEXT) return;
    const part: Part = [BAR, ...barPlace(bar), barRadius, 0];
    add(place, part);
    lastBar = { area: bar, part, place };
  };
  /** Save a box only if its fill, border, or shadow is visible. */
  const addBox = (element: Element, box: Area, style: CSSStyleDeclaration, place: Place) => {
    const sides = ["Top", "Right", "Bottom", "Left"] as const;
    const bordered = sides.some(
      (side) =>
        parseFloat(style[`border${side}Width`]) > 0 &&
        style[`border${side}Style`] !== "none" &&
        !isClear(style[`border${side}Color`]),
    );
    // The focus ring is a shadow, and a reload takes focus away.
    const focused = element.contains(screen.ownerDocument.activeElement);
    const shadow = focused ? "none" : visibleShadow(style.boxShadow);
    if (isClear(style.backgroundColor) && !bordered && shadow === "none") return;
    // With `background-clip: padding-box`, a button’s fill stops at the inside edge of its
    // transparent border.
    const inset = !bordered && style.backgroundClip === "padding-box";
    const edge = (side: (typeof sides)[number]) =>
      inset ? parseFloat(style[`border${side}Width`]) || 0 : 0;
    const filledArea = {
      left: box.left + edge("Left"),
      top: box.top + edge("Top"),
      right: box.right - edge("Right"),
      bottom: box.bottom - edge("Bottom"),
    };
    const each = (name: "Width" | "Style" | "Color") =>
      sides.map((side) => style[`border${side}${name}`]).join(" ");
    const look = lookOf({
      backgroundColor: isClear(style.backgroundColor) ? "" : style.backgroundColor,
      borderRadius: style.borderRadius,
      ...(bordered && {
        borderWidth: each("Width"),
        borderStyle: each("Style"),
        borderColor: each("Color"),
      }),
      boxShadow: shadow === "none" ? "" : shadow,
      opacity: place.opacity === 1 ? "" : String(place.opacity),
    });
    add(place, [BOX, ...exact(filledArea), look, 0]);
  };

  /**
   * Include the empty title placeholder and menu chevron that CSS adds to callouts and code blocks.
   * Neither appears among the element’s children.
   */
  const addGenerated = (element: Element, box: Area, style: CSSStyleDeclaration, place: Place) => {
    const isDrawn = (part: "::before" | "::after") => {
      const { content } = window.getComputedStyle(element, part);
      return content !== "" && content !== "none" && content !== "normal";
    };
    if (element.matches("[data-placeholder]") && isDrawn("::before")) {
      const width = widthOf(element.getAttribute("data-placeholder") ?? "", style);
      addText({ ...box, right: box.left + width }, parseFloat(style.fontSize), place);
    }
    if (element.matches("[data-pick]") && isDrawn("::after")) {
      const right = box.right - parseFloat(style.paddingRight);
      const top = (box.top + box.bottom - PICK_CHEVRON) / 2;
      const area = { left: right - PICK_CHEVRON, top, right, bottom: top + PICK_CHEVRON };
      const icon = OUTLINE_ICONS.indexOf("ui.dropdown.indicator");
      const look = lookOf({ color: style.color, opacity: String(place.opacity * 0.7) });
      add(place, [ICON, ...exact(area), icon, look]);
    }
  };

  const visit = (element: Element, outer: Place) => {
    if (count >= MOST_PARTS) return;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return;
    const opacity = Math.round(outer.opacity * (parseFloat(style.opacity) || 1) * 100) / 100;
    const sticky = style.position === "sticky";
    // A long list renders only the rows near the viewport. Use those rows as placeholders at the
    // top, where the list reopens.
    const skipped = Number(element.getAttribute("data-skipped-rows-height")) || 0;
    const place = {
      ...outer,
      opacity,
      dx: sticky && isSet(style.left, style.right) ? outer.outer.dx : outer.dx,
      dy: sticky && isSet(style.top, style.bottom) ? outer.outer.dy : outer.dy,
    };
    const box = moved(element.getBoundingClientRect(), place);
    const shown = within(box, place.clip);
    // Keep checking children of elements such as `display: contents` that have no box of their own.
    const hasBox = box.right > box.left && box.bottom > box.top;
    if (hasBox && isEmpty(shown) && !(isLine(box) && overlaps(box, place.clip))) return;

    if (element.matches("svg, img, canvas, video, iframe, object, embed")) {
      if (!hasBox || isEmpty(shown)) return;
      const icon = OUTLINE_ICONS.indexOf(element.getAttribute("data-ui-icon") ?? "");
      if (icon >= 0) {
        const look = lookOf({ color: style.color, opacity: opacity === 1 ? "" : String(opacity) });
        add(place, [ICON, ...exact(box), icon, look]);
        return;
      }
      const radius = Math.min(parseFloat(style.borderTopLeftRadius) || barRadius, 16);
      // Clip absolutely positioned images to the icon’s bounds to exclude transparent padding.
      const holder = moved(element.parentElement!.getBoundingClientRect(), place);
      const cut = style.position === "absolute" ? within(shown, holder) : shown;
      addBar(place, isEmpty(cut) ? shown : cut, radius);
      return;
    }
    if (hasBox) addBox(element, box, style, place);
    if (element.matches("textarea, input:not([type]), input[type=text], input[type=search]")) {
      const field = element as HTMLInputElement | HTMLTextAreaElement;
      if (!hasBox) return;
      // Text fields don’t expose line rectangles. Measure the value or placeholder on a canvas and
      // keep only the resulting dimensions.
      const width = widthOf(field.value || field.placeholder, style);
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
        addText({ left: room.left, right, top, bottom: top + height }, size, place);
      }
      return;
    }
    if (!place.scrolls) panels.push(...linesOf(box, place.clip, style));

    let inside = { ...place, dy: place.dy - skipped };
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      // Keep the tab list scrolled to the active tab on reload.
      const staysScrolled = element.matches('[data-starts-at-end], [role="tablist"]');
      inside = {
        clip: shown,
        radius: Math.round(parseFloat(style.borderTopLeftRadius) || 0),
        dx: inside.dx + (staysScrolled ? 0 : element.scrollLeft),
        dy: inside.dy + (staysScrolled ? 0 : element.scrollTop),
        outer: { dx: place.dx, dy: place.dy },
        scrolls: place.scrolls || element.scrollHeight > element.clientHeight + 1,
        opacity,
      };
    }
    if (hasBox) addGenerated(element, box, style, inside);
    // Draw absolutely positioned labels last so their blocks don’t cover them.
    const children = [...element.childNodes];
    const isOver = (child: Node) =>
      child.nodeType === 1 && window.getComputedStyle(child as Element).position === "absolute";
    const over = children.filter(isOver);
    for (const child of [...children.filter((child) => !over.includes(child)), ...over]) {
      if (child.nodeType === 1) visit(child as Element, inside);
      else if (child.nodeType === 3 && /\S/.test((child as Text).data)) {
        range.selectNodeContents(child);
        for (const line of range.getClientRects()) {
          addText(moved(line, inside), parseFloat(style.fontSize), inside);
        }
      }
    }
  };
  visit(screen, {
    clip: view,
    radius: 0,
    dx: 0,
    dy: 0,
    outer: { dx: 0, dy: 0 },
    scrolls: false,
    opacity: 1,
  });
  return {
    panels,
    looks,
    groups: groups.map(({ place, parts }) => [[...exact(place.clip), place.radius], parts]),
  };
}

type Place4 = [x: number, y: number, width: number, height: number];

/** Round positions and sizes to 0.1px to keep boxes, icons, and clipping areas aligned. */
const exact = ({ left, top, right, bottom }: Area): Place4 => {
  const tenth = (value: number) => Math.round(value * 10) / 10;
  return [tenth(left), tenth(top), tenth(right - left), tenth(bottom - top)];
};

/**
 * Round widths to the nearest 4px, with a minimum of 4px. The outline only needs approximate
 * dimensions.
 */
const barPlace = ({ left, top, right, bottom }: Area): Place4 => [
  Math.round(left),
  Math.round(top),
  Math.max(4, Math.round((right - left) / 4) * 4),
  Math.max(2, Math.round(bottom - top)),
];

/** Join adjacent pieces of the same line across links and formatting changes. */
const onSameLine = (last: Area, bar: Area) =>
  Math.abs(last.top + last.bottom - bar.top - bar.bottom) < 6 &&
  bar.left >= last.left &&
  bar.left - last.right < WORD_GAP;

/** Check whether either edge on this axis has a sticky offset. */
const isSet = (...edges: string[]) => edges.some((edge) => edge !== "" && edge !== "auto");

/** Keep thin dividers that the empty area check would otherwise skip. */
const isLine = ({ left, top, right, bottom }: Area) =>
  Math.max(right - left, bottom - top) >= 8 && Math.min(right - left, bottom - top) < 2;

/** Remove transparent shadow layers so they don’t make an empty box look visible. */
function visibleShadow(shadow: string): string {
  const layers = shadow.split(/,(?![^(]*\))/).map((layer) => layer.trim());
  const visible = layers.filter((layer) => {
    const color = /^[a-z]+\([^)]*\)/.exec(layer)?.[0];
    return layer !== "none" && layer !== "" && !(color !== undefined && isClear(color));
  });
  return visible.join(", ") || "none";
}

/** Read the computed placeholder radius so square styles keep their zero radius. */
function placeholderRadius(page: Document): number {
  const probe = page.createElement("div");
  probe.style.borderRadius = "var(--shape-placeholder)";
  page.body.append(probe);
  const radius = parseFloat(page.defaultView!.getComputedStyle(probe).borderTopLeftRadius);
  probe.remove();
  return Number.isFinite(radius) ? Math.round(radius) : BAR_RADIUS;
}

function panelsOf(screen: HTMLElement, view: Area): Panel[] {
  const panel = (selector: string, fill: PanelFill): Panel[] => {
    const element = screen.querySelector(selector);
    if (!element) return [];
    const area = within(element.getBoundingClientRect(), view);
    return isEmpty(area) ? [] : [filled(fill, area)];
  };
  return [
    ...panel('[data-panel="left"], [data-panel-bar="left"]', SIDEBAR),
    ...panel('[data-panel="main"] > [role="tabpanel"]', PAGE),
    ...panel('[data-panel="right"], [data-panel-bar="right"]', PAGE),
  ];
}

const filled = (fill: PanelFill, { left, top, right, bottom }: Area): Panel => [
  fill,
  Math.round(left),
  Math.round(top),
  Math.round(right - left),
  Math.round(bottom - top),
];

/** Treat long, visible borders as dividers. Skip elements with a rounded top left corner. */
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
