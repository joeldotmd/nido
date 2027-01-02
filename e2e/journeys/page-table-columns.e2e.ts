import type { Page } from "@playwright/test";
import { endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";
import { settled } from "../support/workspace.js";

/**
 * A table column's handle and menu, its alignment, and "Column" in the right-click menu on a cell,
 * through the real API and Core, on files in the worker's sample Home. Desktop only: none shows on
 * a touch screen, which has its own handles above the keyboard (`page-table-phone.e2e.ts`). The
 * header row's and the edges' limits are in `table-columns.test.ts`.
 */

const table =
  "| Item  | Store        | Price |\n| ----- | ------------ | ----: |\n| Tent  | Outdoor shop |   189 |\n| Stove | Online       |    45 |\n| Lamp  | Outdoor shop |    22 |";

const cellOf = (page: Page, text: string) =>
  page.locator(".nido-page-content td", { hasText: text }).first();
const handle = (page: Page) => page.getByRole("button", { name: "Column actions" });
const columnMenu = (page: Page) => page.getByRole("menu", { name: "Column actions" });
const cellMenu = (page: Page) => page.getByRole("menu", { name: "Table actions" });

/** Opens the menu of the column the cell saying `text` is in, from its handle. */
async function openColumnMenu(page: Page, text: string) {
  await cellOf(page, text).hover();
  await handle(page).click();
  await expect(columnMenu(page)).toBeVisible();
}

test("hovering a cell shows its column's handle above the table; its menu adds, moves and deletes columns", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "columns-handle", `${table}\n\nAfter.\n`);
  await endOf(page, "Online");
  await cellOf(page, "Online").hover();
  await expect(handle(page)).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  // The handle sits above the table, over the middle of the column.
  const box = await page.locator(".nido-page-content table").boundingBox();
  const column = await cellOf(page, "Online").boundingBox();
  const shown = await handle(page).boundingBox();
  expect(shown!.y + shown!.height).toBeLessThanOrEqual(box!.y);
  expect(Math.abs(shown!.x + shown!.width / 2 - (column!.x + column!.width / 2))).toBeLessThan(2);

  await handle(page).click();
  await columnMenu(page).getByRole("menuitem", { name: "Insert column right" }).click();
  await expect(columnMenu(page)).toHaveCount(0);
  // The cursor is in the new column, in its row, so typing fills that cell in.
  await page.keyboard.type("Gas", { delay: 30 });
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\| Item +\| Store +\| +\| Price \|\n\| -+ \| -+ \| -+ \| -+: \|\n/);
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| Online +\| Gas +\| +45 \|/);

  await openColumnMenu(page, "Gas");
  await columnMenu(page).getByRole("menuitem", { name: "Move column left" }).click();
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| Gas +\| Online +\| +45 \|/);

  await openColumnMenu(page, "Gas");
  await columnMenu(page).getByRole("menuitem", { name: "Delete column" }).click();
  await expect.poll(() => saved(page, file)).not.toContain("Gas");

  // Each is an undo step: undo brings the column back, then moves it right again.
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| Gas +\| Online +\| +45 \|/);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| Online +\| Gas +\| +45 \|/);
  // Then the typing and the column it went in: one step when typed straight after, else two.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("the column's menu aligns it: at once on the Page, and in the file's alignment line", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "columns-align", `${table}\n\nAfter.\n`);
  await openColumnMenu(page, "Online");
  await expect(
    columnMenu(page).getByRole("menuitemradio", { name: "Align left" }),
  ).not.toBeChecked();
  await columnMenu(page).getByRole("menuitemradio", { name: "Align center" }).click();
  await expect(columnMenu(page)).toHaveCount(0);
  await expect(cellOf(page, "Online")).toHaveCSS("text-align", "center");
  await expect(page.locator(".nido-page-content th", { hasText: "Store" })).toHaveCSS(
    "text-align",
    "center",
  );
  await expect.poll(() => saved(page, file)).toMatch(/\| -+ \| :-+: \| -+: \|\n/);

  await openColumnMenu(page, "Online");
  await expect(columnMenu(page).getByRole("menuitemradio", { name: "Align center" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(columnMenu(page)).toHaveCount(0);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toMatch(/\| -+ \| -+ \| -+: \|\n/);
});

test("right-click in a cell: Column opens the column's actions at its side", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "columns-right-click", `${table}\n\nAfter.\n`);
  await cellOf(page, "Online").click({ button: "right" });
  await expect(cellMenu(page).getByRole("menuitem")).toHaveText([
    "Row",
    "Column",
    "Clear contents",
    "Move up",
    "Move down",
    "Move to…",
    "Copy",
    "Duplicate",
    "Delete",
  ]);
  const trigger = cellMenu(page).getByRole("menuitem", { name: "Column" });
  await trigger.hover();
  const side = page.getByRole("menu", { name: "Column" });
  await expect(side).toBeVisible();
  // Measured once it has finished sliding in.
  await settled(page);
  const item = await trigger.boundingBox();
  const list = await side.boundingBox();
  expect(list!.x).toBeGreaterThanOrEqual(item!.x + item!.width - 2);
  await side.getByRole("menuitem", { name: "Duplicate column" }).click();
  await expect(cellMenu(page)).toHaveCount(0);
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| Online +\| Online +\| +45 \|/);
});

test("a right-click on the column's handle opens its menu", async ({ page, nido }) => {
  await openPage(page, nido, "columns-handle-right-click", `${table}\n\nAfter.\n`);
  await cellOf(page, "Tent").hover();
  await handle(page).click({ button: "right" });
  await expect(columnMenu(page)).toBeVisible();
  await expect(
    columnMenu(page).getByRole("menuitem", { name: "Move column left" }),
  ).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(columnMenu(page)).toHaveCount(0);
});

test("after the handle's Align, Move column right or Delete column, typing goes on in the Page", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "columns-focus-after", `${table}\n\nAfter.\n`);
  await endOf(page, "Online");
  const steps = [
    { text: "Online", action: "Align center", typed: "Qa" },
    { text: "Tent", action: "Move column right", typed: "Qb" },
    { text: "189", action: "Delete column", typed: "Qc" },
  ];
  for (const { text, action, typed } of steps) {
    await openColumnMenu(page, text);
    await columnMenu(page)
      .getByRole(action.startsWith("Align") ? "menuitemradio" : "menuitem", {
        name: action,
      })
      .click();
    await expect(columnMenu(page)).toHaveCount(0);
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeFocused();
    await page.keyboard.type(typed, { delay: 30 });
    await expect.poll(() => saved(page, file)).toContain(typed);
  }
  expect(await saved(page, file)).not.toContain("189");
});

test("typing goes on in the Page when the pointer leaves the table as the column's menu closes", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "columns-leave-closing", `${table}\n\nAfter.\n`);
  await endOf(page, "Online");
  const after = page.locator(".nido-page-content p", { hasText: "After." });
  const steps = [
    { text: "Online", action: "Align center", typed: "Qa" },
    { text: "189", action: "Delete column", typed: "Qb" },
  ];
  for (const { text, action, typed } of steps) {
    await openColumnMenu(page, text);
    const role = action.startsWith("Align") ? "menuitemradio" : "menuitem";
    await columnMenu(page).getByRole(role, { name: action }).click();
    // Straight off the table, while the menu is still closing: left of "After.", as the menu
    // reaches down over it.
    const box = await after.boundingBox();
    await page.mouse.move(box!.x - 20, box!.y + box!.height / 2);
    await expect(columnMenu(page)).toHaveCount(0);
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeFocused();
    await page.keyboard.type(typed, { delay: 30 });
    await expect.poll(() => saved(page, file)).toContain(typed);
  }
});

test("with the column's menu open, a right-click in a cell opens the right-click menu", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "columns-handle-then-cell", `${table}\n\nAfter.\n`);
  // The menu opens under the last column's handle, clear of the first column.
  await openColumnMenu(page, "45");
  // The menu's backdrop covers the Page, so the click goes to a point rather than the cell.
  const cell = await cellOf(page, "Tent").boundingBox();
  await page.mouse.click(cell!.x + 6, cell!.y + cell!.height / 2, { button: "right" });
  await expect(cellMenu(page)).toBeVisible();
  await expect(columnMenu(page)).toHaveCount(0);
  // The keyboard still reaches it once the column's menu has finished closing.
  await page.waitForTimeout(600);
  await page.keyboard.press("ArrowDown");
  await expect(cellMenu(page).getByRole("menuitem", { name: "Row" })).toBeFocused();
  await cellMenu(page).getByRole("menuitem", { name: "Clear contents" }).click();
  await expect.poll(() => saved(page, file)).toMatch(/\| +\| Outdoor shop +\| +189 \|/);
});
