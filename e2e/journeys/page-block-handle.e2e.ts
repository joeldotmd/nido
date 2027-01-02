import { writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { cursorBlock, endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Use the mouse to edit blocks and check the saved files in the sample Home. The stories cover
 * handle placement for each block type.
 */

const callout = "> [!TIP] Before you go\n> Check the poles.";
const list = "- Boots\n- Map\n  - Compass";
const table = "| Item | Price |\n| ---- | ----- |\n| Tent | 189   |";

const handle = (page: Page) => page.getByRole("button", { name: "Block actions" });
const menu = (page: Page) => page.getByRole("menu", { name: "Block actions" });

/** The file's text below its front matter. */
const body = async (page: Page, file: string) =>
  (await saved(page, file)).replace(/^---\n[\s\S]*?\n---\n/, "");

/** Moves the mouse onto `words`, then through the margin onto the handle, and opens its menu. */
async function openMenu(page: Page, words: string) {
  const text = page.locator(".nido-page-content").getByText(words, { exact: true });
  await text.hover({ position: { x: 5, y: 5 } });
  // Wait for the handle to reach the target block before clicking. Table handles sit above the
  // table, and callout handles sit above the title line.
  await expect
    .poll(async () => {
      const shown = await handle(page).boundingBox();
      if (shown === null) return Infinity;
      const line = await text.evaluate((element) => {
        const table = element.closest("table");
        const { top, height } = element.getBoundingClientRect();
        return table ? table.getBoundingClientRect().top - 13 : top + height / 2;
      });
      return Math.abs(shown.y + shown.height / 2 - line);
    })
    .toBeLessThan(30);
  const box = (await handle(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.down();
  await page.mouse.up();
  await expect(menu(page)).toBeVisible();
}

const pick = async (page: Page, name: string) => {
  await menu(page).getByRole("menuitem", { name, exact: true }).click();
  await expect(menu(page)).toHaveCount(0);
};

test("moves, duplicates, deletes and turns blocks into quotes from the handle's menu", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "block-handle",
    `Packing.\n\n${list}\n\n${callout}\n\n${table}\n\nAfter.\n`,
  );
  const reads = (...blocks: string[]) =>
    expect.poll(() => body(page, file)).toBe(`${blocks.join("\n\n")}\n`);

  // Hovering alone leaves the menu closed. Move the paragraph even though the cursor is elsewhere.
  await endOf(page, "After.");
  await openMenu(page, "Packing.");
  await expect(page.locator(".nido-picked-block")).toHaveText("Packing.");
  await pick(page, "Move down");
  await reads(list, "Packing.", callout, table, "After.");
  await expect(page.locator(".nido-picked-block")).toHaveCount(0);
  expect(await cursorBlock(page)).toBe("Packing.");

  // Deleting Compass removes the empty nested list but leaves Map in place.
  await openMenu(page, "Compass");
  await pick(page, "Delete");
  const shorter = "- Boots\n- Map";
  await reads(shorter, "Packing.", callout, table, "After.");

  // The title targets the whole callout. A cell targets the whole table.
  await openMenu(page, "Before you go");
  await menu(page).getByRole("menuitem", { name: "Turn into" }).click();
  await page.getByRole("menuitemradio", { name: "Quote", exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  const quote = "> Before you go\n>\n> Check the poles.";
  await reads(shorter, "Packing.", quote, table, "After.");
  await openMenu(page, "Tent");
  await pick(page, "Duplicate");
  await reads(shorter, "Packing.", quote, table, table, "After.");

  // Each is one undo step.
  for (const left of [
    [shorter, "Packing.", quote, table, "After."],
    [shorter, "Packing.", callout, table, "After."],
    [list, "Packing.", callout, table, "After."],
  ]) {
    await page.keyboard.press(`${mod}+z`);
    await reads(...left);
  }
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("turns a block into another type from the handle's menu", async ({ page, nido }) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "block-turn-into",
    `Packing.\n\n${list}\n- Rope\n\nAfter.\n`,
  );
  const reads = (...blocks: string[]) =>
    expect.poll(() => body(page, file)).toBe(`${blocks.join("\n\n")}\n`);
  const turn = async (words: string, ...names: string[]) => {
    await openMenu(page, words);
    await menu(page).getByRole("menuitem", { name: "Turn into" }).click();
    for (const name of names.slice(0, -1)) await page.getByRole("menuitem", { name }).click();
    await page.getByRole("menuitemradio", { name: names.at(-1)!, exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
  };

  await endOf(page, "After.");
  await turn("Packing.", "Headings", "Heading 2");
  await reads("## Packing.", `${list}\n- Rope`, "After.");
  expect(await cursorBlock(page)).toBe("Packing.");

  // Only Map changes type. Its nested item, Compass, joins Rope in the list below.
  await turn("Map", "Text");
  await reads("## Packing.", "- Boots", "Map", "- Compass\n- Rope", "After.");
  await page.keyboard.press(`${mod}+z`);
  await reads("## Packing.", `${list}\n- Rope`, "After.");
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("keeps the callout body when converting to a heading, a to-do, or a code block", async ({
  page,
  nido,
}) => {
  const tip = "> [!TIP] Before you go\n> Check the **poles**.\n>\n> - Tent";
  const { file, opened } = await openPage(page, nido, "callout-turn-into", `${tip}\n\nAfter.\n`);
  for (const [names, made] of [
    [["Headings", "Heading 2"], "## Before you go\n\nCheck the **poles**.\n\n- Tent"],
    [["To-do"], "- [ ] Before you go\n\n  Check the **poles**.\n\n  - Tent"],
    [["Code block"], "```\nBefore you go\n\nCheck the **poles**.\n\n- Tent\n```"],
  ] as const) {
    await openMenu(page, "Before you go");
    await menu(page).getByRole("menuitem", { name: "Turn into" }).click();
    if (names.length > 1) await page.getByRole("menuitem", { name: names[0] }).click();
    await page.getByRole("menuitemradio", { name: names.at(-1)!, exact: true }).click();
    await expect.poll(() => body(page, file)).toBe(`${made}\n\nAfter.\n`);
    await page.keyboard.press(`${mod}+z`);
    await expect.poll(() => saved(page, file)).toBe(opened);
  }
});

test("shows a list of bullets and to-dos with its boxes, and changes one item at a time", async ({
  page,
  nido,
}) => {
  // Markers and spaces the page wouldn't write itself: they stay on the items nobody changes.
  const mixed = "* Boots\n* [x]  Map\n    * Compass\n* [ ] Rope";
  const { file, opened } = await openPage(page, nido, "mixed-list", `${mixed}\n\n1. [ ] First\n`);
  const reads = (...items: string[]) =>
    expect.poll(() => body(page, file)).toBe(`${items.join("\n")}\n\n1. [ ] First\n`);
  const turn = async (words: string, from: string, to: string) => {
    await openMenu(page, words);
    await menu(page).getByRole("menuitem", { name: "Turn into" }).click();
    await expect(page.getByRole("menuitemradio", { name: from, exact: true })).toBeChecked();
    await page.getByRole("menuitemradio", { name: to, exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
  };
  const content = page.locator(".nido-page-content");

  await expect(content.getByRole("checkbox")).toHaveCount(3);
  await expect(content.getByRole("checkbox", { name: "To-do: Map" })).toBeChecked();
  await expect(content.getByText("[ ]")).toHaveCount(0);
  // A to-do beside a bullet keeps its own bullet, as one in a numbered list keeps its number.
  const map = content.getByRole("listitem").filter({ hasText: "Map" });
  await expect(map).toHaveCSS("list-style-type", "disc");
  await expect(content.getByRole("listitem").filter({ hasText: "First" })).toHaveCSS(
    "list-style-type",
    "decimal",
  );

  await turn("Boots", "Bulleted list", "To-do");
  await reads("* [ ] Boots", "* [x]  Map", "    * Compass", "* [ ] Rope");
  await turn("Rope", "To-do", "Bulleted list");
  await reads("* [ ] Boots", "* [x]  Map", "    * Compass", "* Rope");
  await content.getByRole("checkbox", { name: "To-do: Boots" }).click();
  await reads("* [x] Boots", "* [x]  Map", "    * Compass", "* Rope");
  // A numbered item keeps its number with a box and without one.
  await turn("First", "To-do", "Numbered list");
  await expect.poll(() => saved(page, file)).toMatch(/\n1\. First\n$/);
  await turn("First", "Numbered list", "To-do");
  await expect.poll(() => saved(page, file)).toMatch(/\n1\. \[ \] First\n$/);
  for (let step = 0; step < 5; step++) await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("an open menu follows its block when the file changes, and closes when it's gone", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "block-handle-disk",
    "First.\n\nSecond.\n\nThird.\n",
  );
  await openMenu(page, "Second.");
  const picked = page.locator(".nido-picked-block");
  const changed = opened.replace("First.", "New.\n\nFirst.").replace("Second.", "Second, changed.");
  await writeFile(file, changed);
  await expect(picked).toHaveText("Second, changed.");
  await expect(menu(page)).toBeVisible();
  // Check that the handle follows the paragraph to its new position.
  await expect
    .poll(async () => {
      const [block, shown] = [await picked.boundingBox(), await handle(page).boundingBox()];
      return Math.abs(block!.y + block!.height / 2 - shown!.y - shown!.height / 2);
    })
    .toBeLessThan(2);

  const without = changed.replace("Second, changed.\n\n", "");
  await writeFile(file, without);
  await expect(menu(page)).toHaveCount(0);
  await expect(picked).toHaveCount(0);
  expect(await saved(page, file)).toBe(without);
});

/** Takes the handle of the block with `words` and moves the mouse to `x`, `y`, still pressed. */
async function takeBlock(page: Page, words: string, to: { x: number; y: number }) {
  await openMenu(page, words);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator(".nido-picked-block")).toHaveCount(0);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.locator("[data-nido-dragged-copy]")).toBeVisible();
}
const dropLine = (page: Page) => page.locator("[data-nido-drop-line]");
const draggedCopy = (page: Page) => page.locator("[data-nido-dragged-copy]");
/** Just inside the top or bottom of the block with `words`. */
async function edgeOf(page: Page, words: string, edge: "top" | "bottom") {
  const text = page.locator(".nido-page-content").first().getByText(words, { exact: true });
  const { x, y, height } = (await text.boundingBox())!;
  return { x: x + 40, y: edge === "top" ? y + 3 : y + height - 3 };
}

test("moves a block by dragging its handle, and Escape leaves it where it was", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "block-drag",
    `Packing.\n\n${list}\n\n${callout}\n\n${table}\n\nAfter.\n`,
  );
  const reads = (...blocks: string[]) =>
    expect.poll(() => body(page, file)).toBe(`${blocks.join("\n\n")}\n`);

  await endOf(page, "Packing.");
  await takeBlock(page, "Tent", await edgeOf(page, "Packing.", "top"));
  await expect(dropLine(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(draggedCopy(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(menu(page)).toHaveCount(0);
  expect(await saved(page, file)).toBe(opened);

  await takeBlock(page, "Tent", await edgeOf(page, "Packing.", "top"));
  await page.mouse.up();
  await reads(table, "Packing.", list, callout, "After.");
  await expect(draggedCopy(page)).toHaveCount(0);
  await expect(menu(page)).toHaveCount(0);

  // The callout goes last, then a click on its handle still opens the menu.
  await takeBlock(page, "Before you go", await edgeOf(page, "After.", "bottom"));
  await page.mouse.up();
  await reads(table, "Packing.", list, "After.", callout);
  await openMenu(page, "Before you go");
  await page.keyboard.press("Escape");

  // Each drop is one undo step.
  await page.keyboard.press(`${mod}+z`);
  await reads(table, "Packing.", list, callout, "After.");
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("scrolls the page while a block is dragged at its edge", async ({ page, nido }) => {
  const lines = Array.from({ length: 60 }, (_, index) => `Line ${index + 1}.`);
  const { file } = await openPage(page, nido, "block-drag-far", `${lines.join("\n\n")}\n`);
  await takeBlock(page, "Line 1.", { x: 600, y: page.viewportSize()!.height - 4 });
  await expect(page.getByText("Line 60.", { exact: true })).toBeInViewport();
  const end = await edgeOf(page, "Line 60.", "bottom");
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await expect(dropLine(page)).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => body(page, file))
    .toBe(`${[...lines.slice(1), "Line 1."].join("\n\n")}\n`);
});

test("a dragged block is followed when the file changes, and let go when it's gone", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "block-drag-disk",
    "First.\n\nSecond.\n\nThird.\n\nFourth.\n",
  );
  await takeBlock(page, "Second.", await edgeOf(page, "Fourth.", "bottom"));
  const changed = opened.replace("First.", "New.\n\nFirst.").replace("Second.", "Second, changed.");
  await writeFile(file, changed);
  await expect(page.locator(".nido-dragged-block")).toHaveText("Second, changed.");
  await expect(draggedCopy(page)).toHaveText("Second, changed.");
  const end = await edgeOf(page, "Fourth.", "bottom");
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  const moved = "New.\n\nFirst.\n\nThird.\n\nFourth.\n\nSecond, changed.\n";
  await expect.poll(() => body(page, file)).toBe(moved);

  await takeBlock(page, "Third.", await edgeOf(page, "First.", "top"));
  const without = (await saved(page, file)).replace("Third.\n\n", "");
  await writeFile(file, without);
  await expect(draggedCopy(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(menu(page)).toHaveCount(0);
  expect(await saved(page, file)).toBe(without);
});
