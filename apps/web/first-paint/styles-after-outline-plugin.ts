import type { Plugin } from "vite";
import { isAppPage } from "./app-page.ts";

const STYLESHEET = /\s*<link rel="stylesheet"[^>]*>/g;
const OUTLINE_END = "<!-- loading outline ends -->";

/**
 * Move the stylesheet links after the outline in the built HTML. The browser can then paint the
 * outline while the CSS loads, and the app still waits for its styles.
 */
export function stylesAfterOutline(html: string): string {
  const [before, after, ...more] = html.split(OUTLINE_END);
  if (before === undefined || after === undefined || more.length > 0) {
    throw new Error(
      `Unable to position the stylesheet. Expected exactly one "${OUTLINE_END}" marker in index.html.`,
    );
  }
  const links = before.match(STYLESHEET) ?? [];
  return `${before.replace(STYLESHEET, "")}${OUTLINE_END}${links.join("")}${after}`;
}

export function stylesAfterOutlinePlugin(): Plugin {
  return {
    name: "nido-styles-after-outline",
    apply: "build",
    // Run after Vite inserts the stylesheet links.
    transformIndexHtml: {
      order: "post",
      handler: (html, { filename }) => (isAppPage(filename) ? stylesAfterOutline(html) : undefined),
    },
  };
}
