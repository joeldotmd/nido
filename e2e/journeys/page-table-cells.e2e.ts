import { cursorBlock, endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Typing in a table's cells, through the real API and Core, on files in the worker's sample Home.
 * Each journey uses a folder of its own, since journeys in a worker share the Home.
 */

const table =
  "| Item  | Store        | Price |\n| ----- | ------------ | ----: |\n| Tent  | Outdoor shop |   189 |\n| Stove | Online       |    45 |";

// @layout: a phone's keyboard has no Shift+Enter, and there too Enter moves down.
test("Enter in a cell goes to the cell below, and in the last row adds a row @layout", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "table-enter", `# Camping\n\n${table}\n\nAfter.\n`);
  await endOf(page, "Outdoor shop");
  await page.keyboard.press("Enter");
  await expect.poll(() => cursorBlock(page)).toBe("Online");
  // Enter moved the cursor and changed nothing: typing goes on in the cell below.
  await page.keyboard.type(" store", { delay: 30 });
  await expect.poll(() => saved(page, file)).toContain("| Stove | Online store |    45 |\n");

  await page.keyboard.press("Enter");
  await expect.poll(() => cursorBlock(page)).toBe("");
  await page.keyboard.type("Lamp", { delay: 30 });
  // The new row is in the same column as the cell Enter was pressed in.
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\| Stove \| Online store \| +45 \|\n\| +\| Lamp +\| +\|\n\nAfter\.\n/);
  await expect(page.locator(".nido-page-content table tr")).toHaveCount(4);
});

test("Shift+Enter starts a new line in the cell, written <br>; undo takes it away", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "table-break", `${table}\n\nAfter.\n`);
  await endOf(page, "Outdoor shop");
  await page.keyboard.press("Shift+Enter");
  await expect.poll(() => saved(page, file)).toMatch(/\| Outdoor shop<br> *\|/);
  // Longer than the editor's history joins edits for (500 ms): the letter is an undo step of its
  // own, not one with the break.
  await page.waitForTimeout(600);
  await page.keyboard.type("x", { delay: 30 });
  await expect.poll(() => saved(page, file)).toContain("| Outdoor shop<br>x |");
  await expect(page.locator(".nido-page-content table tr")).toHaveCount(3);

  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toMatch(/\| Outdoor shop<br> *\|/);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("after a web address in a cell is saved, typing goes on in the cell", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "table-address", `${table}\n\nAfter.\n`);
  await endOf(page, "Tent");
  await page.keyboard.type(" https://example.com", { delay: 40 });
  // With nothing typed after it, the address is still text, written with a backslash.
  await expect.poll(() => saved(page, file)).toMatch(/\| Tent https\\:\/\/example\.com +\|/);
  // The space after it makes it a link, and typing goes on in the cell.
  await page.keyboard.type(" x", { delay: 40 });
  await expect(page.locator(".nido-page-content table a")).toHaveCount(1);
  await expect.poll(() => saved(page, file)).toMatch(/\| Tent https:\/\/example\.com x +\|/);
  await expect.poll(() => saved(page, file)).toContain("\n\nAfter.\n");
});

const columns = [
  ...["Day", "Date", "Place", "Stay", "Travel", "Food", "Tickets", "Gear", "Paid by"],
  ...["Booking", "Phone", "Check-in", "Total"],
];
const wideRows = [
  [
    "Mon",
    "12 May",
    "Lyon",
    "Hostel",
    "Train",
    "34",
    "0",
    "12",
    "Sam",
    "LY-20418",
    "+33 4 72 00 11 22",
    "15:00",
    "46",
  ],
  [
    "Tue",
    "13 May",
    "Annecy",
    "Camping",
    "Bus",
    "28",
    "18",
    "0",
    "Ana",
    "AN-77310",
    "+33 4 50 45 00 33",
    "14:00",
    "46",
  ],
];
const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
const wide = [line(columns), `|${" --- |".repeat(columns.length)}`, ...wideRows.map(line)].join(
  "\n",
);

test("the cell with the cursor has a ring inside its borders; a drag tints whole cells @layout", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "table-ring", `${table}\n\nAfter.\n`);
  await endOf(page, "Online");
  const cell = page.locator(".nido-page-content td.nido-cursor-cell");
  await expect(cell).toHaveText("Online");
  await expect(cell).toHaveCSS("outline-width", "2px");
  await expect(cell).toHaveCSS("outline-offset", "-2px");

  await page.getByText("Tent", { exact: true }).hover();
  await page.mouse.down();
  await page.getByText("Online", { exact: true }).hover();
  await page.mouse.up();
  await expect(page.locator(".nido-page-content td.selectedCell")).toHaveCount(4);
  await expect(page.locator(".nido-page-content .nido-cursor-cell")).toHaveCount(0);
});

test("a wide table fades where there are more columns; Tab keeps the cursor's cell clear @layout", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "table-wide", `# Trip\n\n${wide}\n\nAfter.\n`);
  const shown = page.locator(".nido-page-content table");
  await expect(shown).toHaveAttribute("data-nido-more-right", "");
  await expect(shown).not.toHaveAttribute("data-nido-more-left");
  // The Page itself never scrolls sideways.
  expect(await page.evaluate(() => document.scrollingElement?.scrollLeft ?? 0)).toBe(0);

  await endOf(page, "Lyon");
  for (let step = 0; step < 9; step++) await page.keyboard.press("Tab");
  await expect.poll(() => cursorBlock(page)).toBe("15:00");
  await expect(shown).toHaveAttribute("data-nido-more-left", "");
  await expect(shown).toHaveAttribute("data-nido-more-right", "");
  // The cell stands clear of both 40px fades.
  const sides = await page.evaluate(() => {
    const ringed = document.querySelector(".nido-page-content .nido-cursor-cell");
    const box = ringed?.closest("table")?.getBoundingClientRect();
    const cellBox = ringed?.getBoundingClientRect();
    return box && cellBox ? [cellBox.left - box.left, box.right - cellBox.right] : null;
  });
  expect(sides?.[0]).toBeGreaterThanOrEqual(40);
  expect(sides?.[1]).toBeGreaterThanOrEqual(40);
});
