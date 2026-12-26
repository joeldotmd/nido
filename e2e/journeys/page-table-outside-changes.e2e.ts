import { readFile, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { editorSelection, endOf, openPage, saved } from "../support/page-typing.js";
import { expect, layout, test } from "../support/fixtures.js";

const TABLE = [
  "| Item   | Who | Cost |",
  "| ------ | --- | ---: |",
  "| Dinner | Ana |   60 |",
  "| Lunch  | Sam |   15 |",
  "| Tram   | Sam |   24 |",
].join("\n");
const PAGE = `Costs:\n\n${TABLE}\n\nEnd.\n`;

/** The toasts asking about a kept pair. */
const pairToasts = (page: Page) =>
  page.locator("[data-slot=toast]", { hasText: "Both versions kept" });

const row = (page: Page, words: string) =>
  page.locator(".nido-page-content tr", { hasText: words });

/**
 * Rewrites each cell reading `words` as `mine`, and before the save goes, rewrites the same cell
 * in the file as `theirs`, as another editor would.
 */
async function bothChange(
  page: Page,
  file: string,
  opened: string,
  changes: { words: string; mine: string; theirs: string }[],
) {
  // The save waits until the file is written, so it meets the other edit however slow the machine.
  let release = () => {};
  const written = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saves = "**/items/document/edits";
  await page.route(saves, async (route) => {
    await written;
    await route.fallback();
  });
  let text = opened;
  for (const { words, mine, theirs } of changes) {
    await endOf(page, words);
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type(mine);
    text = text.replace(new RegExp(`\\|\\s*${words}\\s*\\|`), `| ${theirs} |`);
  }
  await writeFile(file, text);
  release();
  await page.unroute(saves);
}

test(
  "a cell changed on disk in another row: only that row glows, and my cell keeps the cursor",
  layout,
  async ({ page, nido }) => {
    const { file, opened } = await openPage(page, nido, "table-outside-row", PAGE);
    await endOf(page, "Ana");

    await writeFile(file, opened.replace("| Tram   | Sam |   24 |", "| Tram passes | Sam | 24 |"));
    const changed = row(page, "Tram passes");
    await expect(changed).toBeVisible({ timeout: 15_000 });
    await expect(changed).toHaveClass(/nido-outside-change/);
    await expect(page.locator(".nido-page-content table.nido-outside-change")).toHaveCount(0);
    await expect(page.locator(".nido-page-content tr.nido-outside-change")).toHaveCount(1);
    expect(
      await changed
        .locator("td")
        .first()
        .evaluate((cell) => getComputedStyle(cell, "::after").animationName),
    ).toBe("nido-outside-change");
    const end = { text: "Ana", offset: 3 };
    expect(await editorSelection(page)).toEqual({ from: end, to: end });
    await expect(changed).not.toHaveClass(/nido-outside-change/, { timeout: 6000 });

    await page.keyboard.type(" Lee");
    const text = await saved(page, file);
    expect(text).toMatch(/\| Dinner\s+\| Ana Lee \|/);
    expect(text).toMatch(/\| Tram passes \|/);
  },
);

test(
  "the same cell changed here and on disk: both rows show, marked, with the row's toast",
  layout,
  async ({ page, nido }) => {
    const { file, opened } = await openPage(page, nido, "table-outside-both", PAGE);
    await bothChange(page, file, opened, [{ words: "60", mine: "45", theirs: "70" }]);
    const theirs = page.locator(".nido-page-content tr.nido-kept-theirs", { hasText: "70" });
    const mine = page.locator(".nido-page-content tr.nido-kept-mine", { hasText: "45" });
    await expect(theirs).toBeVisible({ timeout: 15_000 });
    await expect(mine).toBeVisible();
    await expect(pairToasts(page)).toHaveCount(1);
    await expect(pairToasts(page)).toContainText(
      "Another device, an agent or someone else edited this row at the same time.",
    );
    // Each tag sits on its row's top border, at the end of the table in view.
    const table = await page.locator(".nido-page-content table").boundingBox();
    for (const [side, kept] of [
      ["theirs", theirs],
      ["mine", mine],
    ] as const) {
      const tag = page.locator(`.nido-kept-tag-${side}`);
      await expect(tag).toHaveText(side === "mine" ? "My edit" : "Other edit");
      const box = (await tag.boundingBox())!;
      const rowBox = (await kept.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(table!.x + table!.width);
      expect(box.x + box.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
      expect(Math.abs(box.y + box.height / 2 - rowBox.y)).toBeLessThanOrEqual(2);
    }
    // One pair: no border.
    await expect(page.locator(".nido-kept-asked")).toHaveCount(0);

    await pairToasts(page).getByRole("button", { name: "Keep my edit" }).click();
    await expect(pairToasts(page)).toHaveCount(0);
    await expect(page.locator(".nido-page-content .nido-kept")).toHaveCount(0);
    await expect.poll(() => saved(page, file)).toMatch(/\| Dinner\s+\| Ana \|\s+45 \|/);
    expect(await readFile(file, "utf8")).not.toMatch(/\b70\b/);
  },
);

test("'Keep other edit' on a pair of rows keeps their row and removes mine", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "table-outside-other", PAGE);
  await bothChange(page, file, opened, [{ words: "60", mine: "45", theirs: "70" }]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await pairToasts(page).getByRole("button", { name: "Keep other edit" }).click();
  await expect(page.locator(".nido-page-content .nido-kept")).toHaveCount(0);
  await expect.poll(() => saved(page, file)).toMatch(/\| Dinner\s+\| Ana \|\s+70 \|/);
  expect(await readFile(file, "utf8")).not.toMatch(/\b45\b/);
});

test("two pairs of rows: the one the front toast asks about has a border round each row", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "table-outside-two", PAGE);
  await bothChange(page, file, opened, [
    { words: "60", mine: "45", theirs: "70" },
    { words: "24", mine: "20", theirs: "30" },
  ]);
  await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
  // The cursor is in the second pair, so it's in front.
  await expect(page.locator(".nido-page-content tr.nido-kept-asked")).toHaveCount(2);
  await expect(row(page, "Tram").first()).toHaveClass(/nido-kept-asked/);
  await expect(row(page, "Tram").last()).toHaveClass(/nido-kept-asked/);
  await expect(row(page, "Dinner").first()).not.toHaveClass(/nido-kept-asked/);
});

test("the same header cell changed here and on disk: both tables show, with no row glowing", async ({
  page,
  nido,
}) => {
  const { opened, file } = await openPage(page, nido, "table-outside-header", PAGE);
  await bothChange(page, file, opened, [{ words: "Cost", mine: "Price", theirs: "Amount" }]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(pairToasts(page)).toContainText("edited this block at the same time");
  await expect(page.locator(".nido-page-content table.nido-kept-theirs")).toContainText("Amount");
  await expect(page.locator(".nido-page-content table.nido-kept-mine")).toContainText("Price");
  // At once: a glow would fade by itself.
  expect(await page.locator(".nido-page-content .nido-outside-change").count()).toBe(0);
});

// An editor update can undo Shift+Home. Check the editor’s selection before replacing the text.
async function selectBlock(page: Page, words: string) {
  await expect(async () => {
    await endOf(page, words);
    await page.keyboard.press("Shift+Home");
    expect(await editorSelection(page)).toEqual({
      from: { text: words, offset: 0 },
      to: { text: words, offset: words.length },
    });
  }).toPass({ timeout: 10_000 });
}

// Edit Tram while the Dinner save waits. Keeping both Dinner rows shifts Tram down one row.
test("keeps both edits in the right table rows when the first save merges outside changes", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "table-outside-while-saving", PAGE);
  let release = () => {};
  const written = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = () => {};
  const onItsWay = new Promise<void>((resolve) => {
    started = resolve;
  });
  const saves = "**/items/document/edits";
  await page.route(saves, async (route) => {
    started();
    await written;
    await route.fallback();
  });
  await selectBlock(page, "60");
  await page.keyboard.insertText("45");
  await onItsWay;
  await selectBlock(page, "24");
  await page.keyboard.insertText("20");
  await writeFile(file, opened.replace(/\|\s*60\s*\|/, "| 70 |").replace(/\|\s*24\s*\|/, "| 30 |"));
  release();
  await page.unroute(saves);

  await expect
    .poll(() => saved(page, file))
    .toMatch(
      /\| Dinner\s*\| Ana \|\s*70 \|\n\| Dinner\s*\| Ana \|\s*45 \|\n\| Lunch\s*\| Sam \|\s*15 \|\n\| Tram\s*\| Sam \|\s*30 \|\n\| Tram\s*\| Sam \|\s*20 \|\n/,
    );
  // Each insertion gets its own save. Both Dinner rows (70 and 45) remain in the file,
  // but only the Tram conflict gets a notification.
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
});
