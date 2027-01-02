import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { endOf, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

declare global {
  interface Window {
    /** What the app copied, by type, in this journey. */
    nidoCopies?: Record<string, string>[];
  }
}

const TRIP = "# Weekend trip\n\nPack **light**, and bring water.\n\n- Train at 9\n";

/** Keeps what the app copies, by type, in place of the browser's clipboard. */
async function watchCopies(page: Page) {
  await page.addInitScript(() => {
    const copies: Record<string, string>[] = [];
    window.nidoCopies = copies;
    navigator.clipboard.write = async (items) => {
      for (const item of items) {
        const texts = item.types.map(async (type) => [
          type,
          await (await item.getType(type)).text(),
        ]);
        copies.push(Object.fromEntries(await Promise.all(texts)));
      }
    };
  });
  return () => page.evaluate(() => window.nidoCopies ?? []);
}

test("Copy Page contents copies what the Page shows, edits not saved yet included", async ({
  page,
  nido,
}) => {
  const copies = await watchCopies(page);
  const { file } = await openPage(page, nido, "copy-unsaved", TRIP, "weekend-trip.md");
  // Saves wait, so what's typed stays unsaved while it's copied.
  await page.route("**/items/document/edits", () => undefined);
  const editor = page.locator(".nido-page-content [contenteditable=true]");
  await editor.getByText("Train at 9").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" sharp");

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy page contents" }).click();
  await expect.poll(async () => (await copies()).length).toBe(1);
  const [copied] = await copies();
  expect(await readFile(file, "utf8")).not.toContain("sharp");
  // Markdown for apps that take text: the body as a save would write it, without the properties.
  expect(copied?.["text/plain"]).toBe(
    "# Weekend trip\n\nPack **light**, and bring water.\n\n- Train at 9 sharp\n",
  );
  expect(copied?.["text/html"]).toContain("<strong>light</strong>");
  expect(copied?.["text/html"]).toContain("Train at 9 sharp");

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy as plain text" }).click();
  await expect.poll(async () => (await copies()).length).toBe(2);
  expect((await copies())[1]).toEqual({
    "text/plain": "Weekend trip\n\nPack light, and bring water.\n\nTrain at 9 sharp",
  });
});

/** Choose Copy in the menu of the block that shows `words`, and return what it copied. */
async function copyBlock(
  page: Page,
  copies: () => Promise<Record<string, string>[]>,
  words: string,
) {
  const count = (await copies()).length;
  await page.mouse.move(0, 0);
  const handle = page.getByRole("button", { name: "Block actions" });
  await expect(handle).toHaveCount(0);
  await page
    .locator(".nido-page-content")
    .getByText(words)
    .last()
    .hover({ position: { x: 5, y: 5 } });
  await handle.click();
  await page.getByRole("menuitem", { name: "Copy", exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect.poll(async () => (await copies()).length).toBe(count + 1);
  return (await copies())[count]!;
}

test("Copy in a block's menu copies that block as written, without its ID, and changes nothing", async ({
  page,
  nido,
}) => {
  const copies = await watchCopies(page);
  const id = "<!-- nido:block-id=01900000-0000-7000-8000-0000000c0b1e -->";
  const { file, opened } = await openPage(
    page,
    nido,
    "copy-block",
    `Pack __light__,\nand bring *water*.\n\n* Train at 9\n  1. Tickets\n\n${id}\n> [!TIP] Remember\n> Snacks.\n`,
  );
  const copy = (words: string) => copyBlock(page, copies, words);

  const paragraph = await copy("and bring");
  expect(paragraph["text/plain"]).toBe("Pack __light__,\nand bring *water*.");
  expect(paragraph["text/html"]).toContain("<strong>light</strong>");
  expect((await copy("Tickets"))["text/plain"]).toBe("1. Tickets");
  expect((await copy("Remember"))["text/plain"]).toBe("> [!TIP] Remember\n> Snacks.");
  expect(await readFile(file, "utf8")).toBe(opened);

  // Hold the save request open so the copy includes an unsaved edit.
  await page.route("**/items/document/edits", () => undefined);
  await page.locator(".nido-page-content").getByText("Train at 9").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" sharp");
  expect((await copy("Train at 9"))["text/plain"]).toBe("- Train at 9 sharp\n  1. Tickets");
  expect(await readFile(file, "utf8")).toBe(opened);
});

test("Copy in a cell's right-click menu copies only the table, even inside a quote", async ({
  page,
  nido,
}) => {
  const copies = await watchCopies(page);
  const table = "| Item | Price |\n| --- | ---: |\n| **Tent** | 189 |";
  const quoted = `Before.\n\n${table}\n\nAfter.`.replace(/^(?=.)/gm, "> ").replace(/^$/gm, ">");
  const { file, opened } = await openPage(page, nido, "copy-table", `${quoted}\n`);
  await page.locator(".nido-page-content td", { hasText: "189" }).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Table actions" });
  await menu.getByRole("menuitem", { name: "Copy", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await copies()).length).toBe(1);
  const [copied] = await copies();
  expect(copied?.["text/plain"]).toBe(table);
  expect(copied?.["text/html"]).toContain("<strong>Tent</strong>");
  expect(copied?.["text/html"]).not.toContain("blockquote");
  expect(await readFile(file, "utf8")).toBe(opened);
});

test("a block copied from its menu keeps its box, language and links in another page", async ({
  page,
  nido,
}) => {
  const copies = await watchCopies(page);
  const blocks =
    "Read [the plan](plan.md).\n\n- [x] Book the van\n\n```ts\nconst boxes = 30;\n```\n";
  await openPage(page, nido, "copy-from", blocks);
  const copied = [];
  for (const words of ["Read", "Book the van", "const boxes"])
    copied.push(await copyBlock(page, copies, words));

  const { file } = await openPage(page, nido, "copy-to", "Start.\n", "to.md");
  await endOf(page, "Start.");
  for (const [index, data] of copied.entries()) {
    await page.keyboard.press("Enter");
    // Leave the to-do list before pasting the code.
    if (index === 2) await page.keyboard.press("Enter");
    await page.locator(".nido-page-content [contenteditable=true]").evaluate((element, data) => {
      const clipboard = new DataTransfer();
      for (const [type, value] of Object.entries(data)) clipboard.setData(type, value);
      element.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
      );
    }, data);
  }
  await expect.poll(() => saved(page, file)).toContain(`Start.\n\n${blocks}`);
});
