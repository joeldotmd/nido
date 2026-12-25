import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { openPage } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * A save's answer gives the Page's blocks their keys again, which draws them anew; what's on the
 * screen stays where it is meanwhile, on a long Page too, where the blocks away from the screen
 * aren't laid out (`kept-scroll-place.ts`).
 */

const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const block = (page: Page, n: number) =>
  editor(page)
    .locator("p")
    .filter({ hasText: `Part ${n}.` });

/** A paragraph long enough to wrap over a few lines. */
const part = (n: number) =>
  `Part ${n}. ${"Some words that wrap over a few lines of the Page, as notes do. ".repeat(6)}`;

test("a save's answer leaves the lines on the screen where they are @layout", async ({
  page,
  nido,
}) => {
  const parts = Array.from({ length: 120 }, (_, index) => part(index + 1));
  const { file } = await openPage(page, nido, "save-place", `# Long\n\n${parts.join("\n\n")}\n`);
  // Every block laid out once, so each keeps its height away from the screen.
  for (const n of [30, 60, 90, 120, 60]) await block(page, n).scrollIntoViewIfNeeded();

  await block(page, 60).click();
  // The end of the paragraph, past its wrapped lines.
  await page.evaluate(`(() => {
    const editor = document.querySelector(".nido-page-content .ProseMirror").editor;
    let end = null;
    editor.state.doc.descendants((node, position) => {
      if (node.type.name === "paragraph" && node.textContent.startsWith("Part 60.")) {
        end = position + node.nodeSize - 1;
      }
    });
    editor.commands.setTextSelection(end);
  })()`);
  const shown = block(page, 62);
  await shown.scrollIntoViewIfNeeded();
  const drawn = await shown.elementHandle();
  // New lines: the save's answer gives every block a key of its own again.
  await page.keyboard.type(" Added.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("A new line.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Another new line.");
  const before = await shown.boundingBox();

  await expect.poll(() => readFile(file, "utf8")).toContain("Another new line.");
  // The blocks are drawn anew once typing has paused.
  await expect.poll(() => drawn?.evaluate((element) => element.isConnected)).toBe(false);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  const after = await shown.boundingBox();
  // Within a pixel: the Page scrolls by whole ones.
  expect(Math.abs((after?.y ?? NaN) - (before?.y ?? NaN))).toBeLessThan(1);
});
