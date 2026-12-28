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
  await pick(page, "Turn into quote");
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
