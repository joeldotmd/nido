import type { Page } from "@playwright/test";
import { endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Adding a table and deleting one, through the real API and Core, on files in the worker's sample
 * Home. Deleting is desktop only: the right-click menu doesn't show on a touch screen.
 */

/** The file's text below its front matter, which the first save adds with the Page's ID. */
const body = async (page: Page, file: string) =>
  (await saved(page, file)).replace(/^---\n[\s\S]*?\n---\n/, "");

const table =
  "| Item  | Store        | Price |\n| ----- | ------------ | ----: |\n| Tent  | Outdoor shop |   189 |\n| Stove | Online       |    45 |\n| Lamp  | Outdoor shop |    22 |";

test("Delete in the right-click menu removes the whole table from the file and one undo restores it", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "table-delete", `Before.\n\n${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Table actions" });
  await menu.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".nido-page-content table")).toHaveCount(0);
  await expect.poll(() => body(page, file)).toBe("Before.\n\nAfter.\n");

  // The cursor is at the start of the block after it, so typing goes on there.
  await page.keyboard.type("Then ", { delay: 30 });
  await expect.poll(() => body(page, file)).toBe("Before.\n\nThen After.\n");

  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => body(page, file)).toBe("Before.\n\nAfter.\n");
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator(".nido-page-content table")).toHaveCount(1);
  await expect.poll(() => body(page, file)).toBe(`Before.\n\n${table}\n\nAfter.\n`);
});

test('"/table" adds a table of 3 columns, a header row and 2 rows; what\'s typed in it goes in the file', async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "table-add", "Camping list\n");
  await endOf(page, "Camping list");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/table", { delay: 30 });
  const menu = page.getByRole("listbox", { name: "Block menu" });
  await expect(menu.getByRole("option")).toHaveText(["Table"]);
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  const table = page.locator(".nido-page-content table");
  await expect(table.locator("tr")).toHaveCount(3);
  await expect(table.locator("tr").first().locator("th")).toHaveCount(3);
  // The cursor is in the first cell; Tab goes through the cells.
  for (const word of ["Item", "Store", "Price", "Tent", "Outdoor shop", "189"]) {
    await page.keyboard.type(word, { delay: 30 });
    await page.keyboard.press("Tab");
  }
  await expect
    .poll(() => body(page, file))
    .toMatch(
      /^Camping list\n\n\| Item +\| Store +\| Price +\|\n\| -+ +\| -+ +\| -+ +\|\n\| Tent +\| Outdoor shop +\| 189 +\|\n\| +\| +\| +\|\n$/,
    );
});
