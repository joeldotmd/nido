import type { Locator, Page } from "@playwright/test";
import { cursorBlock, editorSelection, endOf, openPage, saved } from "../support/page-typing.js";
import { expect, layout, test } from "../support/fixtures.js";

/**
 * Test the phone toolbar's Table action and the cursor's row and column handles above the keyboard
 * through the real API and Core. Give each journey its own folder because workers share their
 * sample Home across journeys. Handle placement and tap targets are covered in
 * `table-phone.test.ts`, actions in `table-rows.test.ts` and `table-columns.test.ts`.
 */

const table =
  "| Item  | Store        | Price |\n| ----- | ------------ | ----: |\n| Tent  | Outdoor shop |   189 |\n| Stove | Online       |    45 |\n| Lamp  | Outdoor shop |    22 |";
const KEYBOARD = 300;

const bar = (page: Page) => page.getByRole("toolbar", { name: "Page editing" });
const barButton = (page: Page, name: string) =>
  bar(page).getByRole("button", { name, exact: true });
const handle = (page: Page, name: "Row actions" | "Column actions") =>
  page.getByRole("button", { name, exact: true });
const menu = (page: Page, name: string) => page.getByRole("menu", { name, exact: true });
const item = (within: Locator, name: string) => within.getByRole("menuitem", { name, exact: true });
const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const cellOf = (page: Page, text: string) =>
  page.locator(".nido-page-content :is(td, th)", { hasText: text }).first();
const rowsOf = (page: Page) => page.locator(".nido-page-content tr");

/**
 * Makes the visible part of the window shorter by a keyboard's height while something takes
 * typing, as a phone's on-screen keyboard does; an emulated phone has no keyboard of its own.
 */
async function withKeyboard(page: Page) {
  await page.addInitScript((height) => {
    const viewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });
    const measure = () => {
      const typing =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.isContentEditable
          : false;
      viewport.height = window.innerHeight - (typing ? height : 0);
      viewport.dispatchEvent(new Event("resize"));
    };
    measure();
    document.addEventListener("focusin", measure, true);
    document.addEventListener("focusout", () => setTimeout(measure), true);
    window.addEventListener("resize", measure);
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  }, KEYBOARD);
}

/** A tap where the browser takes touch, else a click; at `position` in `target` if given. */
async function press(page: Page, target: Locator, position?: { x: number; y: number }) {
  const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  await (touch ? target.tap({ position }) : target.click({ position }));
}

/** Opens a Page holding the table with a keyboard, the cursor at the end of the cell `words`. */
async function inTable(
  page: Page,
  nido: Parameters<typeof openPage>[1],
  folder: string,
  words = "45",
  text = `${table}\n\nAfter.\n`,
) {
  await withKeyboard(page);
  const { file } = await openPage(page, nido, folder, text);
  await endOf(page, words);
  await expect(bar(page)).toBeVisible();
  return file;
}

/** The middle of `target`'s box. */
async function middle(target: Locator) {
  const box = await target.boundingBox();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

/** Whether nothing went from the Page: the keyboard, and the bar with it, stay. */
async function keyboardStays(page: Page) {
  await expect(editor(page)).toBeFocused();
  await expect(bar(page)).toBeVisible();
}

test(
  "in a table, \"Table\" takes the block menu's place and the cursor's row and column get handles",
  layout,
  async ({ page, nido }) => {
    await inTable(page, nido, "phone-table-show", "After.");
    await expect(barButton(page, "Block actions")).toBeVisible();
    await expect(barButton(page, "Table")).toHaveCount(0);
    await expect(page.locator("[data-nido-table-handle]")).toHaveCount(0);

    await endOf(page, "45");
    await expect(barButton(page, "Table")).toBeVisible();
    await expect(barButton(page, "Block actions")).toHaveCount(0);
    // In the block menu's place, after "+".
    const second = bar(page).getByRole("button").nth(1);
    await expect(second).toHaveAttribute("aria-label", "Table");
    await expect(handle(page, "Row actions")).toBeVisible();
    await expect(handle(page, "Column actions")).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCount(0);
    // The handles are glass, just as on desktop.
    await expect(handle(page, "Row actions").locator("span").first()).toHaveCSS(
      "backdrop-filter",
      "blur(12px)",
    );

    // Both outside the table: the row's beside its row, the column's above its column.
    const box = (await page.locator(".nido-page-content table").boundingBox())!;
    const row = await handle(page, "Row actions").boundingBox();
    const column = await handle(page, "Column actions").boundingBox();
    expect(row!.x + row!.width).toBeLessThanOrEqual(box.x);
    expect(column!.y + column!.height).toBeLessThanOrEqual(box.y);
    const stove = await middle(cellOf(page, "45"));
    const price = await middle(cellOf(page, "Price"));
    expect(Math.abs(row!.y + row!.height / 2 - stove.y)).toBeLessThan(2);
    expect(Math.abs(column!.x + column!.width / 2 - price.x)).toBeLessThan(2);
    // A tap counts on a strip 44 tall beside the row, and 44 wide above the column.
    expect(row!.height).toBe(44);
    expect(column!.width).toBe(44);

    // They follow the cursor to another cell, and go when it leaves the table.
    await endOf(page, "Tent");
    const tent = await middle(cellOf(page, "Tent"));
    const moved = await handle(page, "Row actions").boundingBox();
    expect(Math.abs(moved!.y + moved!.height / 2 - tent.y)).toBeLessThan(2);
    await endOf(page, "After.");
    await expect(page.locator("[data-nido-table-handle]")).toHaveCount(0);
    await expect(barButton(page, "Block actions")).toBeVisible();
  },
);

test(
  "the row's handle opens its actions above the bar, inserts down the left and moves down the right; each works by tap",
  layout,
  async ({ page, nido }) => {
    const file = await inTable(page, nido, "phone-table-row");
    await press(page, handle(page, "Row actions"));
    const rowMenu = menu(page, "Row actions");
    await expect(rowMenu).toBeVisible();
    await keyboardStays(page);
    await expect(handle(page, "Row actions")).toHaveAttribute("data-on", "true");
    await expect(rowsOf(page).nth(2)).toHaveClass(/nido-picked-row/);
    // Above the bar, full width.
    const shown = (await rowMenu.boundingBox())!;
    const barBox = (await bar(page).boundingBox())!;
    expect(Math.abs(shown.y + shown.height - barBox.y)).toBeLessThan(1.5);
    expect(shown.x).toBe(0);
    // The row with the cursor stays in view above it.
    const stove = (await cellOf(page, "Stove").boundingBox())!;
    expect(stove.y + stove.height).toBeLessThanOrEqual(shown.y);
    // By kind: the inserts down the left, the moves down the right.
    const place = async (name: string) => (await item(rowMenu, name).boundingBox())!;
    const above = await place("Insert row above");
    const below = await place("Insert row below");
    const up = await place("Move row up");
    const down = await place("Move row down");
    expect(below.x).toBe(above.x);
    expect(below.y).toBeGreaterThan(above.y);
    expect(down.x).toBe(up.x);
    expect(up.x).toBeGreaterThan(above.x);
    expect(up.y).toBe(above.y);
    expect(down.y).toBe(below.y);
    await expect(item(rowMenu, "Delete row")).toBeVisible();

    await press(page, item(rowMenu, "Insert row below"));
    await expect(rowMenu).toHaveCount(0);
    await expect(rowsOf(page).nth(2)).not.toHaveClass(/nido-picked-row/);
    await keyboardStays(page);
    // The cursor is in the new row, in its column, so typing fills that cell in.
    await page.keyboard.type("Mug", { delay: 30 });
    await expect
      .poll(() => saved(page, file))
      .toMatch(/\| Stove \| Online +\| +45 \|\n\| +\| +\| +Mug \|\n\| Lamp /);

    await press(page, handle(page, "Row actions"));
    await press(page, item(menu(page, "Row actions"), "Move row up"));
    await expect.poll(() => saved(page, file)).toMatch(/\| Tent .*\n\| +\| +\| +Mug \|\n\| Stove /);
    await keyboardStays(page);

    await press(page, handle(page, "Row actions"));
    await press(page, item(menu(page, "Row actions"), "Delete row"));
    await expect.poll(() => saved(page, file)).not.toContain("Mug");
    await keyboardStays(page);

    // A second tap on the handle closes its menu.
    await press(page, handle(page, "Row actions"));
    await expect(menu(page, "Row actions")).toBeVisible();
    await press(page, handle(page, "Row actions"));
    await expect(page.getByRole("menu")).toHaveCount(0);
    await keyboardStays(page);
  },
);

test(
  "the column's handle: inserts and moves by kind, the alignment in one row of three with the current one checked",
  layout,
  async ({ page, nido }) => {
    const file = await inTable(page, nido, "phone-table-column");
    await press(page, handle(page, "Column actions"));
    const columnMenu = menu(page, "Column actions");
    await expect(columnMenu).toBeVisible();
    await keyboardStays(page);
    await expect(handle(page, "Column actions")).toHaveAttribute("data-on", "true");
    // The handle stays in view above the menu.
    const shown = (await columnMenu.boundingBox())!;
    const column = (await handle(page, "Column actions").boundingBox())!;
    expect(column.y + column.height).toBeLessThanOrEqual(shown.y);

    const place = async (name: string) => (await item(columnMenu, name).boundingBox())!;
    const left = await place("Insert column left");
    const right = await place("Insert column right");
    const moveLeft = await place("Move column left");
    const moveRight = await place("Move column right");
    expect(right.x).toBe(left.x);
    expect(right.y).toBeGreaterThan(left.y);
    expect(moveRight.x).toBe(moveLeft.x);
    expect(moveLeft.x).toBeGreaterThan(left.x);

    const alignment = columnMenu.getByRole("group", { name: "Alignment" });
    await expect(alignment.getByText("Alignment", { exact: true })).toBeVisible();
    const choice = (name: string) => alignment.getByRole("menuitemradio", { name, exact: true });
    await expect(choice("Right")).toHaveAttribute("aria-checked", "true");
    await expect(choice("Left")).toHaveAttribute("aria-checked", "false");
    const boxes = await Promise.all(
      ["Left", "Center", "Right"].map(async (name) => (await choice(name).boundingBox())!),
    );
    // One row of three.
    expect(boxes[1]!.y).toBe(boxes[0]!.y);
    expect(boxes[2]!.y).toBe(boxes[0]!.y);
    expect(boxes[1]!.x).toBeGreaterThan(boxes[0]!.x);
    expect(boxes[2]!.x).toBeGreaterThan(boxes[1]!.x);

    await press(page, choice("Center"));
    await expect(columnMenu).toHaveCount(0);
    await expect.poll(() => saved(page, file)).toMatch(/\| -+ \| -+ \| :-+: \|\n/);
    await keyboardStays(page);

    await press(page, handle(page, "Column actions"));
    await press(page, item(menu(page, "Column actions"), "Insert column left"));
    await page.keyboard.type("Gas", { delay: 30 });
    await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| Online +\| Gas +\| +45 +\|/);
    await keyboardStays(page);

    await press(page, handle(page, "Column actions"));
    await press(page, item(menu(page, "Column actions"), "Delete column"));
    await expect.poll(() => saved(page, file)).not.toContain("Gas");
    await keyboardStays(page);
  },
);

test(
  '"Table" opens Row, Column, Clear contents and the whole table\'s actions; Row and Column open in place',
  layout,
  async ({ page, nido }) => {
    const file = await inTable(page, nido, "phone-table-button");
    await press(page, barButton(page, "Table"));
    const tableMenu = menu(page, "Table actions");
    await expect(tableMenu).toBeVisible();
    await expect(barButton(page, "Table")).toHaveAttribute("aria-expanded", "true");
    await keyboardStays(page);
    expect(
      await tableMenu
        .getByRole("menuitem")
        .evaluateAll((all) => all.map((each) => each.getAttribute("aria-label"))),
    ).toEqual([
      "Row",
      "Column",
      "Clear contents",
      "Move up",
      "Move down",
      "Copy",
      "Duplicate",
      "Move to…",
      "Delete",
    ]);
    await expect(page.locator(".nido-page-content table")).toHaveClass(/nido-picked-block/);
    // The table's own three at the top, and "Delete" alone at the bottom left.
    const at = async (name: string) => (await item(tableMenu, name).boundingBox())!;
    const [clear, up, remove] = [
      await at("Clear contents"),
      await at("Move up"),
      await at("Delete"),
    ];
    expect(clear.y).toBeLessThan(up.y);
    expect(remove.x).toBe(up.x);
    expect(remove.y).toBeGreaterThan((await at("Duplicate")).y);

    await press(page, item(tableMenu, "Row"));
    await expect(item(tableMenu, "Row")).toHaveAttribute("aria-expanded", "true");
    const rows = tableMenu.getByRole("group", { name: "Row" });
    await expect(item(rows, "Insert row above")).toBeVisible();
    // Under "Row", before "Clear contents".
    const group = (await rows.boundingBox())!;
    const rowItem = (await item(tableMenu, "Row").boundingBox())!;
    expect(group.y).toBeGreaterThanOrEqual(rowItem.y + rowItem.height);
    // "Column" in its place closes "Row".
    await press(page, item(tableMenu, "Column"));
    await expect(rows).toHaveCount(0);
    const columns = tableMenu.getByRole("group", { name: "Column" });
    await expect(columns.getByRole("group", { name: "Alignment" })).toBeVisible();
    await press(page, item(columns, "Move column left"));
    await expect(tableMenu).toHaveCount(0);
    await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| +45 \| Online +\|/);
    await keyboardStays(page);

    // "Clear contents" on its own empties the cell with the cursor.
    await press(page, barButton(page, "Table"));
    await press(page, item(menu(page, "Table actions"), "Clear contents"));
    await expect.poll(() => saved(page, file)).toMatch(/\| Stove +\| +\| Online +\|/);
    await keyboardStays(page);

    // A second tap on "Table" closes its menu.
    await press(page, barButton(page, "Table"));
    await press(page, barButton(page, "Table"));
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(barButton(page, "Table")).toHaveAttribute("aria-expanded", "false");

    // The whole table moves past the block after it, and back with Undo.
    await press(page, barButton(page, "Table"));
    await press(page, item(menu(page, "Table actions"), "Move down"));
    await expect.poll(() => saved(page, file)).toMatch(/After\.\n\n\| Item/);
    await keyboardStays(page);
    await press(page, barButton(page, "Undo"));
    await expect.poll(() => saved(page, file)).toMatch(/\|\n\nAfter\.\n$/);

    // "Delete" takes the whole table; typing goes on in the block after it.
    await press(page, barButton(page, "Table"));
    await press(page, item(menu(page, "Table actions"), "Delete"));
    await expect.poll(() => saved(page, file)).not.toContain("|");
    await keyboardStays(page);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.locator("[data-nido-table-handle]")).toHaveCount(0);
    await expect(barButton(page, "Block actions")).toBeVisible();
    await expect.poll(() => cursorBlock(page)).toBe("After.");
  },
);

test(
  "a tap in a cell beside a handle moves the cursor and opens nothing",
  layout,
  async ({ page, nido }) => {
    await inTable(page, nido, "phone-table-beside");
    // At the left edge of the row's first cell, by the row's handle.
    await press(page, cellOf(page, "Stove"), { x: 3, y: 6 });
    await expect.poll(() => cursorBlock(page)).toBe("Stove");
    await expect(page.getByRole("menu")).toHaveCount(0);
    // At the top edge of a header cell, under the column's handle.
    const header = (await cellOf(page, "Price").boundingBox())!;
    await press(page, cellOf(page, "Price"), { x: header.width / 2, y: 2 });
    await expect.poll(() => cursorBlock(page)).toBe("Price");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await keyboardStays(page);
  },
);

test(
  'no handles while words are selected in a cell; "Table" still opens the actions',
  layout,
  async ({ page, nido }) => {
    await inTable(page, nido, "phone-table-selected", "Online");
    await page.keyboard.press("Shift+Home");
    await expect
      .poll(() => editorSelection(page))
      .toEqual({ from: { text: "Online", offset: 0 }, to: { text: "Online", offset: 6 } });
    await expect(page.locator("[data-nido-table-handle]")).toHaveCount(0);
    await press(page, barButton(page, "Table"));
    await expect(menu(page, "Table actions")).toBeVisible();
    // The handles come back once nothing is selected.
    await press(page, barButton(page, "Table"));
    await page.keyboard.press("End");
    await expect(handle(page, "Row actions")).toBeVisible();
  },
);

const columns = [
  ...["Day", "Date", "Place", "Stay", "Travel", "Food", "Tickets", "Gear", "Paid by"],
  ...["Booking", "Phone", "Check-in", "Total"],
];
const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
const wide = [
  line(columns),
  `|${" --- |".repeat(columns.length)}`,
  line(
    ["Mon", "12 May", "Lyon", "Hostel", "Train", "34", "0", "12", "Sam"].concat([
      "LY-1",
      "+33 4",
      "15:00",
      "46",
    ]),
  ),
  line(
    ["Tue", "13 May", "Annecy", "Camping", "Bus", "28", "18", "0", "Ana"].concat([
      "AN-2",
      "+33 5",
      "14:00",
      "46",
    ]),
  ),
].join("\n");

test(
  "in a wide table scrolled sideways, the row's handle stays beside the table and the column's moves with its column",
  layout,
  async ({ page, nido }) => {
    await inTable(page, nido, "phone-table-wide", "Lyon", `# Trip\n\n${wide}\n\nAfter.\n`);
    for (let step = 0; step < 9; step++) await page.keyboard.press("Tab");
    await expect.poll(() => cursorBlock(page)).toBe("15:00");
    // Wait for the table to redraw after Tab scrolls it sideways. If we press End sooner,
    // the redraw can restore the selected text before the editor sees the caret.
    const shown = page.locator(".nido-page-content table");
    await expect(shown).toHaveAttribute("data-nido-more-left", "");
    // End clears the selection so the table handles appear.
    await page.keyboard.press("End");
    const box = (await shown.boundingBox())!;
    const row = (await handle(page, "Row actions").boundingBox())!;
    expect(row.x + row.width).toBeLessThanOrEqual(box.x);
    const over = async () => {
      const column = (await handle(page, "Column actions").boundingBox())!;
      const header = await middle(cellOf(page, "Check-in"));
      return Math.abs(column.x + column.width / 2 - header.x);
    };
    expect(await over()).toBeLessThan(2);
    // Scrolled back a little, the column's handle moves with its column; the row's stays.
    await shown.evaluate((element) => {
      element.scrollLeft -= 40;
    });
    await expect.poll(over).toBeLessThan(2);
    const still = (await handle(page, "Row actions").boundingBox())!;
    expect(still.x).toBe(row.x);
    // Scrolled back to its start: where the column is out of the table's box, as on a phone, its
    // handle goes; on a wider screen it still follows its column.
    await shown.evaluate((element) => {
      element.scrollLeft = 0;
    });
    const out = await page.evaluate(() => {
      const table = document.querySelector(".nido-page-content table")!.getBoundingClientRect();
      const header = [...document.querySelectorAll(".nido-page-content th")]
        .find((each) => each.textContent === "Check-in")!
        .getBoundingClientRect();
      const middle = header.left + header.width / 2;
      return middle < table.left || middle > table.right;
    });
    if (out) await expect(handle(page, "Column actions")).toHaveCount(0);
    else await expect.poll(over).toBeLessThan(2);
    await expect(handle(page, "Row actions")).toBeVisible();
    // A tap on the row's handle there still opens the row's actions.
    await press(page, handle(page, "Row actions"));
    await expect(menu(page, "Row actions")).toBeVisible();
    await keyboardStays(page);
  },
);

test(
  "moves the whole table to a new page from the Table menu on a phone",
  layout,
  async ({ page, nido }) => {
    const file = await inTable(page, nido, "phone-table-move-to");
    await press(page, barButton(page, "Table"));
    await press(page, item(menu(page, "Table actions"), "Move to…"));
    const window = page.getByRole("dialog", { name: "Move to", exact: true });
    await press(page, window.getByRole("button", { name: "phone-table-move-to", exact: true }));
    await press(page, window.getByRole("button", { name: "Move", exact: true }));
    await expect(
      page.getByRole("dialog", { name: "Moved to “phone-table-move-to”" }),
    ).toBeVisible();
    await expect.poll(() => saved(page, file)).not.toContain("| Stove");
    expect(await saved(page, file)).toContain("After.");
  },
);

test(
  "opening Table and then Link leaves no extra space below the table",
  layout,
  async ({ page, nido }) => {
    const text = `${"A line of the packing list.\n\n".repeat(30)}${table}\n`;
    await inTable(page, nido, "phone-table-room", "22", text);
    const padding = () =>
      editor(page).evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).paddingBottom),
      );
    const withBar = await padding();
    for (let time = 0; time < 2; time++) {
      await press(page, barButton(page, "Table"));
      await expect(menu(page, "Table actions")).toBeVisible();
      expect(await padding()).toBeGreaterThan(withBar);
      await press(page, barButton(page, "Link"));
      await expect(bar(page)).toHaveCount(0);
      await expect(menu(page, "Table actions")).toHaveCount(0);
      // The toolbar and this test's keyboard are both gone, and the space for them goes too.
      await expect.poll(padding).toBe(withBar - 44 - KEYBOARD);
      await page.keyboard.press("Escape");
      await expect(bar(page)).toBeVisible();
      await expect.poll(padding).toBe(withBar);
    }
  },
);
