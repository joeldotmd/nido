import type { Page } from "@playwright/test";
import { endOf, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * A web address typed in a Page becomes a link on a space or Enter, and the file has it as typed:
 * no backslash, no brackets. Each journey uses a folder of its own.
 */

const links = (page: Page) => page.locator(".nido-page-content .ProseMirror a");

test("a web address typed and then a space becomes a link, and the file has it as typed", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "typed-link", "Notes.\n");
  await endOf(page, "Notes.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("See https://example.com/a_b, (www.example.com). Done");
  await expect(links(page)).toHaveText(["https://example.com/a_b", "www.example.com"]);
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\nNotes\.\n\nSee https:\/\/example\.com\/a_b, \(www\.example\.com\)\. Done\n$/u);
  expect(await saved(page, file)).not.toContain("\\");

  await page.reload();
  await expect(links(page)).toHaveText(["https://example.com/a_b", "www.example.com"]);
});

test("Enter after a web address makes it a link and a new line", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "typed-link-enter", "Notes.\n");
  await endOf(page, "Notes.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("https://example.com");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Next");
  await expect(links(page)).toHaveText(["https://example.com"]);
  await expect
    .poll(() => saved(page, file))
    .toMatch(/\nNotes\.\n\nhttps:\/\/example\.com\n\nNext\n$/u);
});

test("Backspace right after a web address becomes a link keeps it text, also on reopen", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "typed-link-back", "Notes.\n");
  await endOf(page, "Notes.");
  await page.keyboard.type(" https://example.com ");
  await expect(links(page)).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(links(page)).toHaveCount(0);
  await page.keyboard.type("x");
  const line = page.locator(".nido-page-content p").first();
  await expect(line).toHaveText("Notes. https://example.com x");
  // The file has a backslash before the colon, so it reads the address as text.
  await expect.poll(() => saved(page, file)).toMatch(/\nNotes\. https\\:\/\/example\.com x\n$/u);
  await expect(links(page)).toHaveCount(0);

  await page.reload();
  await expect(line).toHaveText("Notes. https://example.com x");
  await expect(links(page)).toHaveCount(0);

  // Typed again, it's a link again.
  await endOf(page, "Notes. https://example.com x");
  await page.keyboard.type(" https://example.com ");
  await expect(links(page)).toHaveText(["https://example.com"]);
});

test("a web address typed in code stays code", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "typed-link-code", "```\nx\n```\n");
  await endOf(page, "x");
  await page.keyboard.type(" https://example.com ");
  await expect(links(page)).toHaveCount(0);
  await expect.poll(() => saved(page, file)).toContain("```\nx https://example.com");
});
