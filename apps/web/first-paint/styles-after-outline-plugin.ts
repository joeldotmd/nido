import type { Plugin } from "vite";

const STYLESHEET = /\s*<link rel="stylesheet"[^>]*>/g;
const OUTLINE_END = "<!-- loading outline ends -->";

/**
 * TODO(codex): moves the built page's stylesheet from the head to right after the loading outline.
 * In the head, the browser paints nothing until it has arrived. Where it's moved to, the outline
 * paints first, and the app's script still waits for the stylesheet, so nothing shows unstyled.
 */
export function stylesAfterOutline(html: string): string {
  const [before, after, ...more] = html.split(OUTLINE_END);
  if (before === undefined || after === undefined || more.length > 0) {
    throw new Error(`index.html needs "${OUTLINE_END}" once.`);
  }
  const links = before.match(STYLESHEET) ?? [];
  return `${before.replace(STYLESHEET, "")}${OUTLINE_END}${links.join("")}${after}`;
}

export function stylesAfterOutlinePlugin(): Plugin {
  return {
    name: "nido-styles-after-outline",
    apply: "build",
    // After Vite has added its links.
    transformIndexHtml: { order: "post", handler: stylesAfterOutline },
  };
}
