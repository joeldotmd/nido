import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { editorSelection, endOf } from "../support/page-typing.js";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

/**
 * The Link box in a Page, through the real API and Core, on files in the worker's sample Home.
 * Each journey uses a folder of its own, since journeys in a worker share the Home.
 */

const PAGE = `# Trip

Book the tram tickets today.

Check the [packing list](packing-list.md) and the [old map](https://example.com/old).

Run \`npm test\` first.

> [!NOTE] Callout title
> Callout body.
`;

const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const link = (page: Page, text: string) => editor(page).getByRole("link", { name: text });
const box = (page: Page) => page.locator("[data-slot=popover]");
const field = (page: Page) => box(page).getByRole("textbox", { name: "Link" });
const apply = (page: Page) => box(page).getByRole("button", { name: "Apply" });

/** Writes the Page, and a Page it links to, opens it and returns its file. */
async function openPage(
  page: Page,
  nido: { at(...parts: string[]): string; nestPath: string },
  folder: string,
): Promise<string> {
  await mkdir(nido.at("inbox", folder));
  const file = nido.at("inbox", folder, "notes.md");
  await writeFile(file, PAGE);
  await writeFile(nido.at("inbox", folder, "packing-list.md"), "# Packing list\n");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", folder, "notes.md");
  await expect(editor(page)).toBeVisible();
  // Opening the Page writes its ID into it; the journey waits until the editor has that read.
  await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
  return file;
}

const LINE = "Book the tram tickets today.";

/**
 * Selects `from` to `to` in the line "Book the tram tickets today." by keys, again until the
 * editor has it: the read that brings the Page's ID can replace the document under the keys.
 */
async function selectInLine(page: Page, from: number, to = from) {
  await expect(async () => {
    await editor(page).getByText(LINE).click();
    await page.keyboard.press("Home");
    for (let i = 0; i < from; i++) await page.keyboard.press("ArrowRight");
    for (let i = from; i < to; i++) await page.keyboard.press("Shift+ArrowRight");
    expect(await editorSelection(page)).toEqual({
      from: { text: LINE, offset: from },
      to: { text: LINE, offset: to },
    });
  }).toPass({ timeout: 10_000 });
}

/** Selects `words` in the line. */
const select = (page: Page, words: string) =>
  selectInLine(page, LINE.indexOf(words), LINE.indexOf(words) + words.length);

test("Ctrl/⌘+K on selected text links it to the address typed", async ({ page, nido }) => {
  const file = await openPage(page, nido, "box-selected");
  await select(page, "tram tickets");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await expect(box(page).getByRole("textbox")).toHaveCount(1);
  await expect(apply(page)).toBeDisabled();
  await expect(editor(page).locator(".nido-link-box-text")).toHaveText("tram tickets");

  await page.keyboard.type("www.example.com/tram");
  await page.keyboard.press("Enter");
  await expect(box(page)).toBeHidden();
  await expect(link(page, "tram tickets")).toBeVisible();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("Book the [tram tickets](https://www.example.com/tram) today.");
});

test("Ctrl/⌘+K with nothing selected puts in a link with its text", async ({ page, nido }) => {
  const file = await openPage(page, nido, "box-text");
  await endOf(page, LINE);
  await page.keyboard.type(" ");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("tel:+15550100");
  await box(page).getByRole("textbox", { name: "Text" }).fill("Call the host");
  await apply(page).click();
  await expect(link(page, "Call the host")).toBeVisible();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("Book the tram tickets today. [Call the host](tel:+15550100)");
});

test("with nothing selected and no text, the address goes in beside letters and reads back as one link", async ({
  page,
  nido,
}) => {
  const file = await openPage(page, nido, "box-bare");
  await selectInLine(page, "Book".length);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("https://example.com/new");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("Book<https://example.com/new> the tram tickets today.");
  await page.reload();
  await expect(link(page, "https://example.com/new")).toBeVisible();
  await expect(editor(page)).toContainText("Bookhttps://example.com/new the tram tickets today.");
});

test("a paragraph added above while the box is open: the link still goes where the cursor was", async ({
  page,
  nido,
}) => {
  const file = await openPage(page, nido, "box-outside-above");
  await endOf(page, LINE);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace("# Trip\n", "# Trip\n\nCame in above, with words.\n"));
  await expect(editor(page)).toContainText("Came in above, with words.");
  await field(page).fill("https://example.com/late");
  await box(page).getByRole("textbox", { name: "Text" }).fill("late link");
  await apply(page).click();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain(
      "Came in above, with words.\n\nBook the tram tickets today.[late link](https://example.com/late)",
    );
});

test("a paragraph taken out above while the box is open: the link still goes where the cursor was", async ({
  page,
  nido,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  const file = await openPage(page, nido, "box-outside-gone");
  await endOf(page, "Run npm test first.");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace("Book the tram tickets today.\n\n", ""));
  await expect(editor(page)).not.toContainText("Book the tram tickets today.");
  await field(page).fill("https://example.com/late");
  await box(page).getByRole("textbox", { name: "Text" }).fill("late link");
  await apply(page).click();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("Run `npm test` first.[late link](https://example.com/late)");
  expect(errors).toEqual([]);
});

test("a box closed by a change from outside leaves the next popup to close as usual", async ({
  page,
  nido,
}) => {
  const file = await openPage(page, nido, "box-outside-popup");
  await link(page, "old map").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(field(page)).toBeFocused();
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace("[old map](https://example.com/old)", "old map"));
  await expect(box(page)).toBeHidden();

  await link(page, "packing list").click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(editor(page).locator(".nido-link-current")).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});

test("the popup's Edit changes a web link's address", async ({ page, nido }) => {
  const file = await openPage(page, nido, "box-edit");
  await link(page, "old map").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("https://example.com/old");
  await expect(editor(page).locator(".nido-link-current")).toHaveText("old map");
  // The address is selected, so typing replaces it.
  await page.keyboard.type("https://example.com/new");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("the [old map](https://example.com/new).");
});

test("Edit on a link to a Page shows its name as a chip, which the cross clears", async ({
  page,
  nido,
}) => {
  const file = await openPage(page, nido, "box-chip");
  await link(page, "packing list").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(box(page)).toContainText("packing-list.md");
  await expect(apply(page)).toBeEnabled();
  await box(page).getByRole("button", { name: "Clear" }).click();
  await expect(field(page)).toBeFocused();
  await expect(apply(page)).toBeDisabled();
  await page.keyboard.type("https://example.com/list");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("Check the [packing list](https://example.com/list) and");
});

test("a link that runs code is refused once typing pauses, and nothing is written", async ({
  page,
  nido,
}) => {
  const file = await openPage(page, nido, "box-refused");
  await select(page, "tram tickets");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("javascript:alert(1)");
  const line = box(page).getByText("Links that run code are not allowed due to security reasons.");
  await expect(line).toBeVisible();
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Enter");
  await expect(box(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(box(page)).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await expect(link(page, "tram tickets")).toHaveCount(0);
  expect(await readFile(file, "utf8")).toContain("Book the tram tickets today.");
});

test("Ctrl/⌘+K opens nothing where the Page can't write a link: inline code", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "box-code");
  await editor(page).getByText("npm test").click();
  // The click can finish before the editor updates its selection. Until then, Ctrl/⌘+K
  // opens the link box at the start of the heading.
  const line = { text: "Run npm test first.", offset: expect.any(Number) };
  await expect.poll(() => editorSelection(page)).toEqual({ from: line, to: line });
  await page.keyboard.press("ControlOrMeta+k");
  await expect(editor(page)).toBeFocused();
  await expect(box(page)).toHaveCount(0);
});

test("Ctrl/⌘+K in a callout's title links the words selected there, on the callout's first line", async ({
  page,
  nido,
}) => {
  const file = await openPage(page, nido, "box-title");
  // As `selectInLine` does: the editor takes the browser's selection a moment after each key, and
  // Ctrl/⌘+K waits until it has all of "title".
  await expect(async () => {
    await editor(page).getByText("Callout title").click();
    await page.keyboard.press("End");
    for (let i = 0; i < "title".length; i++) await page.keyboard.press("Shift+ArrowLeft");
    await expect
      .poll(() => editorSelection(page), { timeout: 1000 })
      .toEqual({
        from: { text: "Callout title", offset: "Callout ".length },
        to: { text: "Callout title", offset: "Callout title".length },
      });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("www.example.com/title");
  await page.keyboard.press("Enter");
  await expect(link(page, "title")).toBeVisible();
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("> [!NOTE] Callout [title](https://www.example.com/title)\n> Callout body.");
});
