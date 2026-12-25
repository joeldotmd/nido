import type { SizeId, StyleTemplateId } from "@nido/core/settings-contract";

/**
 * Nido's style templates, one block of shared values each in `tokens.css`. `data-style-template` on
 * `<html>` picks one, and on any element draws what's inside it in that template; with none, the
 * page is in Luma. The list is Core's Style template values (`appearance.styleTemplate`).
 */
export const styleTemplates = [
  "luma",
  "rhea",
  "vega",
  "nova",
  "maia",
  "mira",
  "lyra",
] as const satisfies readonly StyleTemplateId[];

export type StyleTemplate = (typeof styleTemplates)[number];

/** Fails to compile when Core has a template this list leaves out. */
const listsEveryTemplate: [Exclude<StyleTemplateId, StyleTemplate>] extends [never] ? true : never =
  true;
void listsEveryTemplate;

export const defaultStyleTemplate: StyleTemplate = "luma";

/** The attribute on `<html>` that picks the template. */
export const styleTemplateAttribute = "data-style-template";

/** What the helpers read and write on the page's root: its attributes. */
export type StyleTemplateRoot = Pick<Element, "getAttribute" | "setAttribute" | "removeAttribute">;

export function isStyleTemplate(value: unknown): value is StyleTemplate {
  return styleTemplates.some((template) => template === value);
}

/** The template the page is drawn in: its attribute's, or Luma without one. */
export function currentStyleTemplate(
  root: StyleTemplateRoot = document.documentElement,
): StyleTemplate {
  const value = root.getAttribute(styleTemplateAttribute);
  return isStyleTemplate(value) ? value : defaultStyleTemplate;
}

/** Draws the page in `template`. Luma, the default, removes the attribute. */
export function applyStyleTemplate(
  template: StyleTemplate,
  root: StyleTemplateRoot = document.documentElement,
): void {
  if (template === defaultStyleTemplate) root.removeAttribute(styleTemplateAttribute);
  else root.setAttribute(styleTemplateAttribute, template);
}

/**
 * Appearance → Size: `data-size` on `<html>` scales the size unit in `tokens.css`; with none, the
 * page is at Normal. On any element it sets the size inside that element, as `data-size="normal"`
 * does on a Style card that isn't chosen. The list is Core's Size values (`appearance.size`).
 */
export const sizes = ["small", "normal", "large"] as const satisfies readonly SizeId[];

export type Size = (typeof sizes)[number];

/** Fails to compile when Core has a size this list leaves out. */
const listsEverySize: [Exclude<SizeId, Size>] extends [never] ? true : never = true;
void listsEverySize;

export const defaultSize: Size = "normal";

/** The attribute that sets the size. */
export const sizeAttribute = "data-size";

export function isSize(value: unknown): value is Size {
  return sizes.some((size) => size === value);
}

/** Draws the page at `size`. Normal, the default, removes the attribute. */
export function applySize(size: Size, root: StyleTemplateRoot = document.documentElement): void {
  if (size === defaultSize) root.removeAttribute(sizeAttribute);
  else root.setAttribute(sizeAttribute, size);
}
