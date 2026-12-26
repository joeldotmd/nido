import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { openPage } from "../support/page-typing.js";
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
  await page.getByRole("menuitem", { name: "Copy Page contents" }).click();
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
