import { applySize, defaultSize, isSize } from "@nido/ui/style-templates";
import { expect, waitFor } from "storybook/test";

/** A CSS length in pixels, read from a hidden box of that height. */
function pixels(length: string): number {
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.height = length;
  document.body.append(probe);
  const height = probe.getBoundingClientRect().height;
  probe.remove();
  return height;
}

/**
 * For a virtual list's play function: scrolls the page holding `list` partway down, then changes
 * Size. At each Size, `kept()`, the space the list keeps above and below the drawn rows, must be
 * the rows not drawn times `rowLength`, a CSS length. Puts Storybook's Size back after.
 */
export async function expectRowsFollowSize({
  list,
  rows,
  drawn,
  kept,
  rowLength,
  globals,
}: {
  list: HTMLElement;
  rows: number;
  drawn: () => number;
  kept: () => number;
  rowLength: string;
  globals: Record<string, unknown>;
}) {
  const shown = isSize(globals.size) ? globals.size : defaultSize;
  let scroller = list.parentElement;
  while (scroller && getComputedStyle(scroller).overflowY !== "auto") {
    scroller = scroller.parentElement;
  }
  if (!scroller) throw new Error("The list has no scrolling page.");
  scroller.scrollTop = scroller.scrollHeight / 2;
  try {
    for (const size of ["large", "small", "normal"] as const) {
      applySize(size);
      const row = pixels(rowLength);
      await waitFor(() => expect(Math.abs(kept() - (rows - drawn()) * row)).toBeLessThan(2));
    }
  } finally {
    applySize(shown);
  }
}
