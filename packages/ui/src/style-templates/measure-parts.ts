/**
 * Measures Nido's real components on the page against a shadcn style's values
 * (`shadcn-values.json`), for the style tests. It runs in a browser because it needs real layout.
 * It compares shape, size and text, never color: shadows are compared without theirs.
 */
import {
  agreedInEveryStyle,
  agreedValues,
  followedParts,
  nidoParts,
  type FollowedPart,
  type NidoPart,
} from "./parts";
import { shadcnValues, type ShadcnStyle } from "./shadcn-values";

/** Each property the test compares, and the computed properties it sets. */
const measured: Record<string, readonly string[]> = {
  "border-radius": [
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-right-radius",
    "border-bottom-left-radius",
  ],
  height: ["height"],
  width: ["width"],
  "min-width": ["min-width"],
  padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  "padding-inline": ["padding-left", "padding-right"],
  "padding-block": ["padding-top", "padding-bottom"],
  "padding-top": ["padding-top"],
  "padding-right": ["padding-right"],
  "padding-bottom": ["padding-bottom"],
  "padding-left": ["padding-left"],
  gap: ["row-gap", "column-gap"],
  "row-gap": ["row-gap"],
  "column-gap": ["column-gap"],
  "border-width": [
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
  ],
  "border-top-width": ["border-top-width"],
  "border-right-width": ["border-right-width"],
  "border-bottom-width": ["border-bottom-width"],
  "border-left-width": ["border-left-width"],
  "box-shadow": ["box-shadow"],
  "font-size": ["font-size"],
  "font-weight": ["font-weight"],
};

/** Tailwind's starting values for the variables shadcn's compiled values read. */
const tailwindDefaults: Record<string, string> = {
  "--tw-border-style": "solid",
  "--tw-inset-shadow": "0 0 #0000",
  "--tw-inset-ring-shadow": "0 0 #0000",
  "--tw-ring-offset-shadow": "0 0 #0000",
  "--tw-ring-shadow": "0 0 #0000",
  "--tw-shadow": "0 0 #0000",
  "--tw-ring-offset-width": "0px",
};

/** Parts that shadcn builds on another one, so they take that one's values first. */
const builtOn: Partial<Record<string, NidoPart>> = {
  "context-menu-sub-content": "context-menu-content",
};

/** The parts an element is: its `data-slot`, and its variant and size where shadcn styles them. */
export function partsOf(element: Element): NidoPart[] {
  const slot = element.getAttribute("data-slot");
  if (!slot) return [];
  const keys = [
    builtOn[slot] ?? "",
    slot,
    `${slot} variant=${element.getAttribute("data-variant") ?? ""}`,
    `${slot} size=${element.getAttribute("data-size") ?? ""}`,
  ];
  return keys.filter((key): key is NidoPart => key in nidoParts);
}

/**
 * Whether a state of a part (see `PartValues`) applies to the element as it is now. States that
 * need a pointer or focus, or that are about the part's children, don't apply.
 */
function stateApplies(element: Element, state: string): boolean {
  if (state === "&") return true;
  const selectors: string[] = [];
  for (const piece of state.split(" >> ")) {
    if (piece.startsWith("@media ")) {
      if (!window.matchMedia(piece.slice("@media ".length)).matches) return false;
    } else if (piece.startsWith("@supports ")) {
      if (!CSS.supports(piece.slice("@supports ".length))) return false;
    } else if (piece.startsWith("&")) {
      selectors.push(`:is(${piece.replaceAll("&", "*")})`);
    } else {
      return false;
    }
  }
  if (selectors.length === 0) return true;
  try {
    return element.matches(`*${selectors.join("")}`);
  } catch {
    // A pseudo-element, such as `&::file-selector-button`, isn't the part itself.
    return false;
  }
}

const anchor = "data-style-test-anchor";

/**
 * Whether a state of a part around the element is about the element, such as a table body's
 * `& tr:last-child`. Later selectors narrow the first one: `&>tr >> &:last-child`.
 */
function descendantStateApplies(ancestor: Element, element: Element, state: string): boolean {
  const pieces = state.split(" >> ");
  if (pieces.some((piece) => !piece.startsWith("&"))) return false;
  const selector = pieces
    .map((piece, index) => (index === 0 ? piece.replace("&", `[${anchor}]`) : piece.slice(1)))
    .join("");
  ancestor.setAttribute(anchor, "");
  try {
    return element.matches(selector);
  } catch {
    return false;
  } finally {
    ancestor.removeAttribute(anchor);
  }
}

/** The part's declarations that apply to the element now, later states over earlier ones. */
function declarationsFor(element: Element, style: ShadcnStyle): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const part of partsOf(element)) {
    const values = shadcnValues.styles[style][nidoParts[part]] ?? {};
    for (const [state, properties] of Object.entries(values)) {
      if (!stateApplies(element, state)) continue;
      for (const [property, value] of Object.entries(properties)) {
        declarations.set(property, value);
      }
    }
  }
  // A part around the element that styles it wins over the element's own values, as its longer
  // selector does in CSS.
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    for (const part of partsOf(ancestor)) {
      const values = shadcnValues.styles[style][nidoParts[part]] ?? {};
      for (const [state, properties] of Object.entries(values)) {
        if (state === "&" || !descendantStateApplies(ancestor, element, state)) continue;
        for (const [property, value] of Object.entries(properties)) {
          declarations.set(property, value);
        }
      }
    }
  }
  for (const part of partsOf(element)) {
    for (const [property, value] of Object.entries({
      ...agreedInEveryStyle[part],
      ...agreedValues[style]?.[part],
    })) {
      declarations.set(property, value);
    }
  }
  return declarations;
}

/**
 * The variables the element's part reads from the parts around it, such as a card's spacing.
 * Tailwind's own (`--tw-…`) don't pass down.
 */
function inheritedVariables(element: Element, style: ShadcnStyle): Map<string, string> {
  const ancestors: Element[] = [];
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    ancestors.unshift(parent);
  }
  const variables = new Map<string, string>();
  for (const ancestor of ancestors) {
    for (const [property, value] of declarationsFor(ancestor, style)) {
      if (property.startsWith("--") && !property.startsWith("--tw-")) {
        variables.set(property, value);
      }
    }
  }
  return variables;
}

/** A shadow list's shapes, without colors: `0px 4px 6px -1px` for each shadow that shows. */
export function shadowShapes(boxShadow: string): string[] {
  if (boxShadow === "none") return [];
  const shadows: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of boxShadow) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      shadows.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  shadows.push(current);
  return shadows
    .map((shadow) => {
      // Drop the color, which is a function such as rgb() or oklab(), or a word.
      const withoutColor = shadow.replaceAll(/[a-z-]+\([^()]*(\([^()]*\)[^()]*)*\)/g, " ");
      const lengths: string[] = withoutColor.match(/-?[\d.]+px/g) ?? [];
      while (lengths.length < 4) lengths.push("0px");
      const inset = /\binset\b/.test(withoutColor) ? "inset " : "";
      return `${inset}${lengths.join(" ")}`;
    })
    .filter((shape) => !/^(0px ){3}0px$/.test(shape))
    .sort();
}

/** What the style's values compute to, read from a hidden element with only those values. */
function expectedValues(
  element: Element,
  declarations: Map<string, string>,
  style: ShadcnStyle,
): Map<string, string> {
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  const variables = new Map([
    ...Object.entries(shadcnValues.theme),
    ...Object.entries(tailwindDefaults),
    ...inheritedVariables(element, style),
  ]);
  for (const [property, value] of variables) probe.style.setProperty(property, value);
  for (const [property, value] of declarations) {
    if (property.startsWith("--") || property in measured) probe.style.setProperty(property, value);
  }
  document.body.append(probe);
  const computed = getComputedStyle(probe);
  const expected = new Map<string, string>();
  for (const [property, value] of declarations) {
    // A percentage depends on where the part sits, which the hidden element doesn't share.
    if (value.includes("%") && property !== "box-shadow") continue;
    for (const longhand of measured[property] ?? []) {
      expected.set(longhand, computed.getPropertyValue(longhand));
    }
  }
  probe.remove();
  return expected;
}

export type Measurement = {
  /** The parts found under the root. */
  parts: Set<NidoPart>;
  /** One line for each value that differs: the part, the property, Nido's value and the style's. */
  differences: string[];
};

/** Measures every part under `root` against `style`. */
export function measureParts(root: ParentNode, style: ShadcnStyle): Measurement {
  const parts = new Set<NidoPart>();
  const differences: string[] = [];
  for (const element of root.querySelectorAll("[data-slot]")) {
    const elementParts = partsOf(element);
    if (elementParts.length === 0) continue;
    for (const part of elementParts) parts.add(part);
    const declarations = declarationsFor(element, style);
    const actual = getComputedStyle(element);
    for (const [longhand, expected] of expectedValues(element, declarations, style)) {
      const nido = actual.getPropertyValue(longhand);
      const same =
        longhand === "box-shadow"
          ? shadowShapes(nido).join(", ") === shadowShapes(expected).join(", ")
          : nido === expected;
      if (!same) {
        differences.push(
          `${elementParts.join(" + ")} ${longhand}: Nido ${nido}, ${style} ${expected}`,
        );
      }
    }
  }
  return { parts, differences: [...new Set(differences)] };
}

/** The followed part an element is: its `data-nido-part`, with its size where the list has one. */
export function followedPartOf(element: Element): FollowedPart | undefined {
  const part = element.getAttribute("data-nido-part");
  if (!part) return undefined;
  const sized = `${part} size=${element.getAttribute("data-size") ?? ""}`;
  return [sized, part].find((key): key is FollowedPart => key in followedParts);
}

/**
 * Find the element that holds the first nonblank text node outside an SVG. A tab label can have its
 * own font size. If there’s no text, measure the part itself.
 */
function textOf(part: Element): Element {
  const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const holder = texts.currentNode.parentElement;
    if (holder && texts.currentNode.nodeValue?.trim() && !holder.closest("svg")) return holder;
  }
  return part;
}

/**
 * Measures every followed part under `root` against the shadcn parts it follows in `style`, for the
 * properties it lists only.
 */
export function measureFollowedParts(
  root: ParentNode,
  style: ShadcnStyle,
): { parts: Set<FollowedPart>; differences: string[] } {
  const parts = new Set<FollowedPart>();
  const differences: string[] = [];
  for (const element of root.querySelectorAll("[data-nido-part]")) {
    const part = followedPartOf(element);
    if (!part) continue;
    parts.add(part);
    const { follows, properties } = followedParts[part];
    const listed: readonly string[] = properties;
    const declarations = new Map<string, string>();
    for (const shadcnPart of follows) {
      const values = shadcnValues.styles[style][shadcnPart] ?? {};
      for (const [state, stateValues] of Object.entries(values)) {
        if (!stateApplies(element, state)) continue;
        for (const [property, value] of Object.entries(stateValues)) {
          if (property.startsWith("--") || listed.includes(property)) {
            declarations.set(property, value);
          }
        }
      }
    }
    const actual = getComputedStyle(element);
    const text = getComputedStyle(textOf(element));
    for (const [longhand, expected] of expectedValues(element, declarations, style)) {
      const nido = (longhand === "font-size" ? text : actual).getPropertyValue(longhand);
      if (nido !== expected) {
        differences.push(`${part} ${longhand}: Nido ${nido}, ${style} ${expected}`);
      }
    }
  }
  return { parts, differences: [...new Set(differences)] };
}
