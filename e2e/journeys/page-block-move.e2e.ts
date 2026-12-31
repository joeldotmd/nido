import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/** "Move to…" in a block's menu, checked in the files of the sample Home. */

const window = (page: Page) => page.getByRole("dialog", { name: "Move to", exact: true });
const place = (page: Page, name: string) => window(page).getByRole("button", { name, exact: true });
const message = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

/** Opens the menu beside `words` and its "Move to…" window. */
async function moveTo(page: Page, words: string) {
  const text = page.locator(".nido-page-content").getByText(words, { exact: true });
  const handle = page.getByRole("button", { name: "Block actions" });
  await expect(async () => {
    await text.hover({ position: { x: 5, y: 5 } });
    const [line, shown] = [await text.boundingBox(), await handle.boundingBox()];
    expect(Math.abs(shown!.y + shown!.height / 2 - line!.y - line!.height / 2)).toBeLessThan(15);
  }).toPass({ timeout: 10_000 });
  await handle.click();
  await page.getByRole("menuitem", { name: "Move to…", exact: true }).click();
  await expect(window(page)).toBeVisible();
}

const body = (text: string) => text.replace(/^---\n[\s\S]*?\n---\n/, "");

test("saves edits to a sibling item, moves the selected item with its children, and opens the destination", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("inbox/block-move"), { recursive: true });
  const lisbon = nido.at("inbox/block-move/Trip to Lisbon.md");
  await writeFile(lisbon, "Pack light.\n");
  const { file } = await openPage(
    page,
    nido,
    "block-move",
    "- Book the hotel\n  - Ask for a quiet room\n- Buy the tickets\n\nAfter.\n",
  );
  await endOf(page, "Buy the tickets");
  await page.keyboard.type(" today");
  await moveTo(page, "Book the hotel");

  await expect(place(page, "notes.md")).toBeDisabled();
  await expect(window(page).getByRole("button", { name: "Move", exact: true })).toBeDisabled();
  await place(page, "Trip to Lisbon.md").click();
  await expect(
    window(page).getByText("This block will be added to the end of “Trip to Lisbon”."),
  ).toBeVisible();
  await window(page).getByRole("button", { name: "Move", exact: true }).click();

  await expect(message(page, "Moved to “Trip to Lisbon”")).toBeVisible();
  await expect(page.locator(".nido-page-content").getByText("Book the hotel")).toHaveCount(0);
  await expect(page.locator(".nido-picked-block")).toHaveCount(0);
  expect(body(await saved(page, file))).toBe("- Buy the tickets today\n\nAfter.\n");
  expect(body(await readFile(lisbon, "utf8"))).toBe(
    "Pack light.\n\n- Book the hotel\n  - Ask for a quiet room\n",
  );
  // Ctrl+Z restores both pages. After a second move, new edits should still save.
  const undoKey = process.platform === "darwin" ? "Meta+z" : "Control+z";
  await page.locator(".nido-page-content [contenteditable=true]").press(undoKey);
  await expect(page.locator(".nido-page-content").getByText("Book the hotel")).toBeVisible();
  expect(body(await saved(page, file))).toBe(
    "- Book the hotel\n  - Ask for a quiet room\n- Buy the tickets today\n\nAfter.\n",
  );
  expect(await readFile(lisbon, "utf8")).toBe("Pack light.\n");
  await expect(message(page, "Moved to “Trip to Lisbon”")).toHaveCount(0);
  await moveTo(page, "Book the hotel");
  await place(page, "Trip to Lisbon.md").click();
  await window(page).getByRole("button", { name: "Move", exact: true }).click();
  await expect(message(page, "Moved to “Trip to Lisbon”")).toBeVisible();
  await endOf(page, "After.");
  await page.keyboard.type(" Then rest.");
  await expect
    .poll(async () => body(await saved(page, file)))
    .toBe("- Buy the tickets today\n\nAfter. Then rest.\n");

  await message(page, "Moved to “Trip to Lisbon”").getByRole("button", { name: "Open" }).click();
  await expect(page.locator(".nido-page-content").getByText("Ask for a quiet room")).toBeVisible();
});

test("finds a Collection by name, creates a page from a block, and undoes the move", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("inbox/block-move-tasks"), { recursive: true });
  await writeFile(
    nido.at("inbox/block-move-tasks/page.md"),
    "---\ntitle: Errands\nnido:\n  schema: nido.page.v1\n  id: 01900000-0000-7000-8000-0000000000e1\n  collection:\n    fields:\n      status:\n        type: status\n---\n",
  );
  const { file } = await openPage(
    page,
    nido,
    "block-move-from",
    "First.\n\nCall the *bank*\\\nAsk about the card.\n",
  );
  // Open the window from the keyboard, without the handle.
  await endOf(page, "First.");
  await page.keyboard.press(`${mod}+Shift+KeyP`);
  await expect(window(page)).toBeVisible();
  await window(page).getByRole("button", { name: "Cancel" }).click();
  await expect(window(page)).toHaveCount(0);

  await page.keyboard.press("Escape");
  await moveTo(page, "First.");
  await window(page).getByRole("textbox").fill("block-move-tasks");
  await expect(
    window(page).getByText("This block will become a new page titled “First.” in “Errands”."),
  ).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(message(page, "Moved to “Errands”")).toBeVisible();
  expect(body(await saved(page, file))).toBe("Call the *bank*\\\nAsk about the card.\n");
  const made = await readFile(nido.at("inbox/block-move-tasks/first/page.md"), "utf8");
  expect(made).toContain("title: First.\n");
  await message(page, "Moved to “Errands”").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".nido-page-content").getByText("First.")).toBeVisible();
  expect(body(await saved(page, file))).toBe("First.\n\nCall the *bank*\\\nAsk about the card.\n");
  await expect(access(nido.at("inbox/block-move-tasks/first"))).rejects.toThrow();
});
