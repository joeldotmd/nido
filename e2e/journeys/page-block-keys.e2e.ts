import type { Page } from "@playwright/test";
import { cursorBlock, endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Use keyboard shortcuts to move and duplicate blocks, then check the Markdown saved in the sample
 * Home.
 */

const ID = "01900000-0000-7000-8000-0000000b10c5";
const idLine = `<!-- nido:block-id=${ID} -->`;
const callout = "> [!TIP] Before you go\n> Check the poles.";
const table = "| Item | Price |\n| ---- | ----- |\n| Tent | 189   |";

/** Return the saved Markdown below the frontmatter. */
const body = async (page: Page, file: string) =>
  (await saved(page, file)).replace(/^---\n[\s\S]*?\n---\n/, "");

test("moves and duplicates paragraphs, list items, callouts and tables, and undoes each in one step", async ({
  page,
  nido,
}) => {
  const list = "- Boots\n- Map\n  - Compass";
  const { file } = await openPage(
    page,
    nido,
    "block-keys",
    `Packing.\n\n${list}\n\n${idLine}\n${callout}\n\n${table}\n\nAfter.\n`,
  );
  const reads = (...blocks: string[]) =>
    expect.poll(() => body(page, file)).toBe(`${blocks.join("\n\n")}\n`);

  // Move the paragraph past the entire list and check that the cursor follows.
  await endOf(page, "Packing.");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  expect(await cursorBlock(page)).toBe("Packing.");
  await reads(list, "Packing.", `${idLine}\n${callout}`, table, "After.");
  await page.keyboard.press(`${mod}+z`);
  await reads("Packing.", list, `${idLine}\n${callout}`, table, "After.");

  // Map takes Compass along and stops at the top of the list.
  await endOf(page, "Map");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  const moved = "- Map\n  - Compass\n- Boots";
  await reads("Packing.", moved, `${idLine}\n${callout}`, table, "After.");

  // Moving from the title preserves the callout ID. Duplicating the callout leaves the ID out of
  // the copy.
  await endOf(page, "Before you go");
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await reads("Packing.", moved, table, `${idLine}\n${callout}`, "After.");
  await page.keyboard.press(`${mod}+d`);
  await reads("Packing.", moved, table, `${idLine}\n${callout}`, callout, "After.");
  // Typing in the copy and creating the copy should undo separately.
  await page.keyboard.type("!");
  const typed = callout.replace("go", "go!");
  await reads("Packing.", moved, table, `${idLine}\n${callout}`, typed, "After.");
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await reads("Packing.", moved, table, `${idLine}\n${callout}`, "After.");

  // Duplicating from a cell copies the entire table.
  await endOf(page, "Tent");
  await page.keyboard.press(`${mod}+d`);
  await reads("Packing.", moved, table, table, `${idLine}\n${callout}`, "After.");
});
