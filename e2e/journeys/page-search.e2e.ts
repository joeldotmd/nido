import { readFile, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { editorSelection, endOf, openPage } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Linking to a Page by searching for it, through the real API and Core, on files in
 * the worker's sample Home. Each journey uses a folder of its own, and names its Pages so no other
 * Page in the Home matches them.
 */

const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const search = (page: Page) => page.locator("[data-slot=page-search]");
const box = (page: Page) => page.locator("[data-slot=popover]");
const rows = (page: Page) => page.getByRole("option");

const ID = /"nido:[0-9a-f-]{36}"/u.source;

test("[[ and letters find a Page; Enter links to it with its path and ID, and the link opens it", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "search-brackets", "# Trip\n\nSee also\n");
  const identified: unknown[] = [];
  page.on("request", (sent) => {
    if (sent.url().endsWith("/items/identify")) identified.push(sent.postDataJSON());
  });
  await writeFile(nido.at("inbox", "search-brackets", "Quokka packing list.md"), "# List\n");
  await endOf(page, "See also");
  await page.keyboard.type(" [[quokka pa");
  await expect(editor(page).locator(".nido-page-search-typed")).toHaveText("[[quokka pa");
  const found = search(page).getByRole("option", { name: "Quokka packing list.md" });
  await expect(found).toHaveAttribute("aria-selected", "true");
  await expect(found).toContainText("inbox/search-brackets");
  // With the default Surface style, the Page behind the list is blurred.
  await expect(search(page)).toHaveCSS("backdrop-filter", /^blur\((?!0px)/);

  await page.keyboard.press("Enter");
  await expect(search(page)).toBeHidden();
  const link = editor(page).getByRole("link", { name: "Quokka packing list" });
  await expect(link).toBeVisible();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toMatch(
      new RegExp(`See also \\[Quokka packing list\\]\\(Quokka%20packing%20list\\.md ${ID}\\)`, "u"),
    );
  // The Page it links to had no ID: it has one now, the one the link holds.
  const linked = await readFile(
    nido.at("inbox", "search-brackets", "Quokka packing list.md"),
    "utf8",
  );
  const id = /^\s+id: (\S+)$/mu.exec(linked)?.[1];
  expect(await readFile(file, "utf8")).toContain(`"nido:${id}"`);
  expect(identified).toContainEqual({
    path: "inbox/search-brackets/Quokka packing list.md",
    seen: expect.stringMatching(/\.\d+$/u),
  });

  await link.click();
  await expect(page.getByRole("tab", { name: "Quokka packing list.md" })).toBeVisible();
});

test("Enter right after the last letter links the Page those letters find, not one listed before", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "search-quick", "# Trip\n\nSee also\n");
  await writeFile(nido.at("inbox", "search-quick", "Numbat field notes.md"), "# Notes\n");
  await endOf(page, "See also");
  await page.keyboard.type(" [[");
  await expect(search(page).getByText("Type to search pages")).toBeVisible();
  // A steady hand: the search waits for typing to pause, so no list for the letters is in yet.
  await page.keyboard.type("numbat", { delay: 60 });
  await page.keyboard.press("Enter");
  await expect(editor(page).getByRole("link", { name: "Numbat field notes" })).toBeVisible();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toMatch(
      new RegExp(`See also \\[Numbat field notes\\]\\(Numbat%20field%20notes\\.md ${ID}\\)`, "u"),
    );
});

test('@ opens the list at once under "Type to search Pages"; Escape leaves the "@"; an email address opens nothing', async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "search-at", "# Trip\n\nAsk\n");
  await endOf(page, "Ask");
  await page.keyboard.type(" @");
  await expect(search(page).getByText("Type to search pages")).toBeVisible();
  await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(search(page)).toBeHidden();
  await expect(editor(page).locator(".nido-page-search-typed")).toHaveCount(0);

  await page.keyboard.type("x ana@example.com");
  await expect(search(page)).toBeHidden();
  await expect.poll(() => readFile(file, "utf8")).toContain("Ask @x ana@example.com");
});

test("the Link box finds Pages by letters, not under a link, and a pick links the selected text", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "search-box", "# Trip\n\nBook the tram tickets.\n");
  await writeFile(nido.at("inbox", "search-box", "Wombat tram plan.md"), "# Plan\n");
  await endOf(page, "Book the tram tickets.");
  await page.keyboard.press("ArrowLeft");
  for (let i = 0; i < "tickets".length; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => editorSelection(page)).toMatchObject({ from: { offset: 14 } });
  await page.keyboard.press("ControlOrMeta+k");
  const field = box(page).getByRole("textbox", { name: "Link" });
  await expect(field).toBeFocused();
  await expect(rows(page)).toHaveCount(0);

  await page.keyboard.type("https://example.com/tram");
  await expect(box(page).getByText("No pages match.")).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
  await field.fill("qqqzzz");
  await expect(box(page).getByText("No pages match.")).toBeVisible();
  await field.fill("wombat tram");
  await expect(box(page).getByRole("option", { name: "Wombat tram plan.md" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(box(page)).toBeHidden();
  // The link is written once the Page found has its ID; the save follows it.
  await expect(editor(page).getByRole("link", { name: "tickets" })).toBeVisible();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toMatch(
      new RegExp(`Book the tram \\[tickets\\]\\(Wombat%20tram%20plan\\.md ${ID}\\)\\.`, "u"),
    );
});
