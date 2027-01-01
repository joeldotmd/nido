import type { Page } from "@playwright/test";
import { cursorBlock, endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";
import { settled } from "../support/workspace.js";

/**
 * A table row's handle and menu, and the right-click menu on a cell, through the real API and
 * Core, on files in the worker's sample Home. Desktop only: neither shows on a touch screen, which
 * has its own handles above the keyboard (`page-table-phone.e2e.ts`). A table Core can't save has
 * neither: `table-rows.test.ts`, as no Markdown table opens that way.
 */

const table =
  "| Item  | Store        | Price |\n| ----- | ------------ | ----: |\n| Tent  | Outdoor shop |   189 |\n| Stove | Online       |    45 |\n| Lamp  | Outdoor shop |    22 |";

const rowsOf = (page: Page) => page.locator(".nido-page-content table tr");
const handle = (page: Page) => page.getByRole("button", { name: "Row actions" });
const rowMenu = (page: Page) => page.getByRole("menu", { name: "Row actions" });
const cellMenu = (page: Page) => page.getByRole("menu", { name: "Table actions" });

test("hovering a row shows its handle and opens nothing; its menu adds, moves and deletes rows", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "rows-handle", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).hover();
  await expect(handle(page)).toBeVisible();
  await expect(page.getByRole("menu")).toHaveCount(0);
  // The handle sits outside the table, at the row's left.
  const box = await page.locator(".nido-page-content table").boundingBox();
  const shown = await handle(page).boundingBox();
  expect(shown!.x + shown!.width).toBeLessThanOrEqual(box!.x);

  await handle(page).click();
  await expect(rowMenu(page)).toBeVisible();
  await expect(rowsOf(page).nth(2)).toHaveClass(/nido-picked-row/);
  await rowMenu(page).getByRole("menuitem", { name: "Insert row below" }).click();
  await expect(rowMenu(page)).toHaveCount(0);
  await expect(rowsOf(page).nth(2)).not.toHaveClass(/nido-picked-row/);
  await expect(rowsOf(page)).toHaveCount(5);
  // The cursor is in the new row, so typing fills it in.
  await page.keyboard.type("Mug", { delay: 30 });
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\| Stove \| Online +\| +45 \|\n\| Mug +\| +\| +\|\n\| Lamp /);

  await page.locator(".nido-page-content td", { hasText: "Mug" }).hover();
  await handle(page).click();
  await rowMenu(page).getByRole("menuitem", { name: "Move row up" }).click();
  await expect.poll(() => saved(page, file)).toMatch(/\| Tent .*\n\| Mug +\| +\| +\|\n\| Stove /);

  await page.locator(".nido-page-content td", { hasText: "Mug" }).hover();
  await handle(page).click();
  await rowMenu(page).getByRole("menuitem", { name: "Delete row" }).click();
  await expect(rowsOf(page)).toHaveCount(4);
  await expect.poll(() => saved(page, file)).not.toContain("Mug");

  // Each is an undo step: undo brings the row back, then moves it down again.
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toMatch(/\| Tent .*\n\| Mug +\| +\| +\|\n\| Stove /);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove .*\n\| Mug +\| +\| +\|\n\| Lamp /);
  // Then the typing and the row it went in: one step when typed straight after, else two.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect(rowsOf(page)).toHaveCount(4);
  await expect.poll(() => saved(page, file)).not.toContain("Mug");
  expect(await saved(page, file)).toBe(opened);
});

test("the header row's menu dims what can't change the header", async ({ page, nido }) => {
  await openPage(page, nido, "rows-header", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content th", { hasText: "Store" }).hover();
  await handle(page).click();
  for (const name of ["Insert row above", "Move row up", "Move row down", "Delete row"]) {
    await expect(rowMenu(page).getByRole("menuitem", { name })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  for (const name of ["Insert row below", "Duplicate row", "Clear contents"]) {
    await expect(rowMenu(page).getByRole("menuitem", { name })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  await page.keyboard.press("Escape");
  await expect(rowMenu(page)).toHaveCount(0);
});

test("the handle's menu fits its row after the Page changed above the table", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-changed-above", `Intro.\n\n${table}\n`);
  await endOf(page, "Intro.");
  // The pointer rests on a row while typing moves the table further down the Page.
  await page.locator(".nido-page-content td", { hasText: "Stove" }).hover();
  await expect(handle(page)).toBeVisible();
  await page.keyboard.type(" More words.", { delay: 30 });
  await expect.poll(() => saved(page, file)).toContain("Intro. More words.");
  await handle(page).click();
  await expect(rowMenu(page).getByRole("menuitem", { name: "Delete row" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await rowMenu(page).getByRole("menuitem", { name: "Delete row" }).click();
  await expect.poll(() => saved(page, file)).not.toContain("Stove");
});

test("a right-click on the handle opens the row's menu", async ({ page, nido }) => {
  await openPage(page, nido, "rows-handle-right-click", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).hover();
  await handle(page).click({ button: "right" });
  await expect(rowMenu(page)).toBeVisible();
  await expect(rowsOf(page).nth(2)).toHaveClass(/nido-picked-row/);
  await expect(cellMenu(page)).toHaveCount(0);
});

test("after the handle's Delete row on the last row, typing goes on in the Page", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-delete-last", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).click();
  await page.locator(".nido-page-content td", { hasText: "Lamp" }).hover();
  await handle(page).click();
  await rowMenu(page).getByRole("menuitem", { name: "Delete row" }).click();
  await expect(rowMenu(page)).toHaveCount(0);
  await expect.poll(() => saved(page, file)).not.toContain("Lamp");
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeFocused();
  // The cursor is left in the row above.
  await page.keyboard.type("Zz", { delay: 30 });
  await expect
    .poll(async () => (await saved(page, file)).split("\n").find((line) => line.includes("Online")))
    .toContain("Zz");
});

test("typing goes on in the Page when the pointer leaves the table as the menu closes", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-leave-closing", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).click();
  const after = page.locator(".nido-page-content p", { hasText: "After." });
  const steps = [
    { text: "Lamp", action: "Delete row", typed: "Qa" },
    { text: "Tent", action: "Insert row below", typed: "Qb" },
  ];
  for (const { text, action, typed } of steps) {
    await page.locator(".nido-page-content td", { hasText: text }).hover();
    await handle(page).click();
    await rowMenu(page).getByRole("menuitem", { name: action }).click();
    // Straight off the rows, while the menu is still closing.
    const box = await after.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await expect(rowMenu(page)).toHaveCount(0);
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeFocused();
    await page.keyboard.type(typed, { delay: 30 });
    await expect.poll(() => saved(page, file)).toContain(typed);
  }
});

test("with the handle's menu open, a right-click in a cell opens the right-click menu", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-handle-then-cell", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).hover();
  await handle(page).click();
  await expect(rowMenu(page)).toBeVisible();
  // Tent's price is above the handle's menu, which opens under Stove's handle.
  // The menu's backdrop covers the Page, so the click goes to a point rather than the cell.
  const cell = await page.locator(".nido-page-content td", { hasText: "189" }).boundingBox();
  await page.mouse.click(cell!.x + cell!.width / 2, cell!.y + cell!.height / 2, {
    button: "right",
  });
  await expect(cellMenu(page)).toBeVisible();
  await expect(rowMenu(page)).toHaveCount(0);
  // The keyboard still reaches it once the handle's menu has finished closing.
  await page.waitForTimeout(600);
  await page.keyboard.press("ArrowDown");
  await expect(cellMenu(page).getByRole("menuitem", { name: "Row" })).toBeFocused();
  await cellMenu(page).getByRole("menuitem", { name: "Clear contents" }).click();
  await expect.poll(() => saved(page, file)).toMatch(/\| Tent +\| Outdoor shop +\| +\|/);
});

test("a second right-click moves the right-click menu to the new cell", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "rows-right-click-again", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Tent" }).click({ button: "right" });
  await expect(cellMenu(page)).toBeVisible();
  // With "Row" open at the side.
  await cellMenu(page).getByRole("menuitem", { name: "Row" }).hover();
  await expect(page.getByRole("menu", { name: "Row" })).toBeVisible();
  // Lamp is clear of the open menu, which opened at Tent's right.
  const lamp = page.locator(".nido-page-content td", { hasText: "Lamp" });
  const cell = await lamp.boundingBox();
  const at = { x: cell!.x + cell!.width - 4, y: cell!.y + cell!.height / 2 };
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(cellMenu(page)).toHaveCount(1);
  // The menu opens where the second right-click was.
  await expect
    .poll(async () => {
      const menu = await cellMenu(page).boundingBox();
      return menu === null ? null : Math.round(Math.hypot(menu.x - at.x, menu.y - at.y) / 10);
    })
    .toBeLessThan(3);
  await cellMenu(page).getByRole("menuitem", { name: "Clear contents" }).click();
  await expect.poll(() => saved(page, file)).toMatch(/\| +\| Outdoor shop +\| +22 \|/);
  expect(await saved(page, file)).toMatch(/\| Tent +\| Outdoor shop +\| +189 \|/);
});

test("right-click in a cell: Row opens the row's actions at its side; Clear contents empties the cell", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-right-click", `${table}\n\nAfter.\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).click({ button: "right" });
  await expect(cellMenu(page)).toBeVisible();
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

  await cellMenu(page).getByRole("menuitem", { name: "Row" }).hover();
  const side = page.getByRole("menu", { name: "Row" });
  await expect(side).toBeVisible();
  // At its side, lined up with "Row", once it has finished sliding in.
  await settled(page);
  const row = await cellMenu(page).getByRole("menuitem", { name: "Row" }).boundingBox();
  const list = await side.boundingBox();
  expect(list!.x).toBeGreaterThanOrEqual(row!.x + row!.width - 2);
  expect(Math.abs(list!.y - row!.y)).toBeLessThan(12);
  await side.getByRole("menuitem", { name: "Duplicate row" }).click();
  await expect(cellMenu(page)).toHaveCount(0);
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\| Stove +\| Online +\| +45 \|\n\| Stove +\| Online +\| +45 \|\n/);

  await page.locator(".nido-page-content td", { hasText: "Outdoor shop" }).first().click({
    button: "right",
  });
  await cellMenu(page).getByRole("menuitem", { name: "Clear contents" }).click();
  await expect.poll(() => saved(page, file)).toMatch(/\| Tent +\| +\| +189 \|/);
  await expect.poll(() => cursorBlock(page)).toBe("");
});

for (const { where, folder, lines } of [
  { where: "on the page", folder: "rows-move-page", lines: (text: string) => text },
  {
    where: "in a quote",
    folder: "rows-move-quote",
    lines: (text: string) => text.replace(/^/gm, "> ").replace(/ $/gm, ""),
  },
  {
    where: "in a list item",
    folder: "rows-move-list",
    lines: (text: string) => `- Pack.\n\n${text.replace(/^(?=.)/gm, "  ")}`,
  },
])
  test(`Move up and Duplicate in the right-click menu change a table ${where}, each with one undo`, async ({
    page,
    nido,
  }) => {
    const start = `${lines(`First.\n\n${table}\n\nLast.`)}\n`;
    const { file } = await openPage(page, nido, folder, start);
    const body = async () => (await saved(page, file)).replace(/^---\n[\s\S]*?\n---\n/, "");
    const pick = async (name: string) => {
      await page.locator(".nido-page-content td", { hasText: "Stove" }).click({ button: "right" });
      await cellMenu(page).getByRole("menuitem", { name, exact: true }).click();
      await expect(cellMenu(page)).toHaveCount(0);
    };
    await pick("Move up");
    await expect.poll(body).toBe(`${lines(`${table}\n\nFirst.\n\nLast.`)}\n`);
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(body).toBe(start);

    await pick("Duplicate");
    await expect.poll(body).toBe(`${lines(`First.\n\n${table}\n\n${table}\n\nLast.`)}\n`);
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(body).toBe(start);
  });

test("Move to… in the right-click menu opens its window for the whole table", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "rows-move-to", `Before.\n\n${table}\n`);
  await page.locator(".nido-page-content td", { hasText: "Stove" }).click({ button: "right" });
  await cellMenu(page).getByRole("menuitem", { name: "Move to…" }).click();
  const window = page.getByRole("dialog", { name: "Move to", exact: true });
  await expect(window).toBeVisible();
  await expect(cellMenu(page)).toHaveCount(0);
  await expect(page.locator("table.nido-picked-block, .nido-picked-block table")).toHaveCount(1);
  // The window has the focus, so Escape closes it.
  await expect(window).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
});

test("the Menu key opens the right-click menu for the cursor's cell, and the keyboard picks", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-keyboard", `${table}\n\nAfter.\n`);
  await endOf(page, "Lamp");
  await page.keyboard.press("Shift+F10");
  await expect(cellMenu(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const side = page.getByRole("menu", { name: "Row" });
  await expect(side).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(cellMenu(page)).toHaveCount(0);
  await page.keyboard.type("Rope", { delay: 30 });
  await expect.poll(() => saved(page, file)).toMatch(/\| Stove .*\n\| Rope +\| +\| +\|\n\| Lamp /);
});

test("where there's no room at the side, Row opens its actions in place under it", async ({
  page,
  nido,
}) => {
  const wide = table.replace(
    "| Outdoor shop |",
    "| Outdoor shop on the high street, by the station |",
  );
  const { file } = await openPage(page, nido, "rows-no-room", `${wide}\n\nAfter.\n`);
  // A right-click at the right of a table that fills a narrow window: no room for the side list.
  await page.setViewportSize({ width: 834, height: 800 });
  const box = await page.locator(".nido-page-content td", { hasText: "189" }).boundingBox();
  const shown = await page.locator(".nido-page-content table").locator("xpath=..").boundingBox();
  const right = Math.min(box!.x + box!.width, shown!.x + shown!.width);
  await page.mouse.click(right - 8, box!.y + 8, { button: "right" });
  await expect(cellMenu(page)).toBeVisible();
  await page.mouse.move(0, 0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await cellMenu(page).getByRole("menuitem", { name: "Row" }).click();
  const group = cellMenu(page).getByRole("group", { name: "Row" });
  await expect(group).toBeVisible();
  await expect(page.getByRole("menu", { name: "Row" })).toHaveCount(0);
  await group.getByRole("menuitem", { name: "Insert row above" }).click();
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\| Item .*\n\| -.*\n\| +\| +\| +\|\n\| Tent /);
});

test("Tab in the last cell adds a row; typing goes on in its first cell", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "rows-tab", `${table}\n\nAfter.\n`);
  await endOf(page, "22");
  await page.keyboard.press("Tab");
  await expect(rowsOf(page)).toHaveCount(5);
  await page.keyboard.type("Rope", { delay: 30 });
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\| Lamp .*\n\| Rope +\| +\| +\|\n\nAfter\.\n/);
});
