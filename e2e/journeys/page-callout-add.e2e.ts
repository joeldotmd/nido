import type { Page } from "@playwright/test";
import { cursorBlock, endOf, mod, openPage, saved, startOf } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Adding a callout from the "/" menu and turning one back into text, through the real API and
 * Core, on files in the worker's sample Home.
 */

/** The file's text below its front matter, which the first save adds with the Page's ID. */
const body = async (page: Page, file: string) =>
  (await saved(page, file)).replace(/^---\n[\s\S]*?\n---\n/, "");

const callout = (page: Page) => page.locator(".nido-page-content aside.nido-callout");

test('"/callout" adds a Note and saves the typed text, then Undo removes the text and a second Undo removes the callout @layout', async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "callout-add", "Packing.\n\nLeave by eight.\n");
  await endOf(page, "Packing.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/callout", { delay: 30 });
  const menu = page.getByRole("listbox", { name: "Block menu" });
  await expect(menu.getByRole("option")).toHaveText(["Callout"]);
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(callout(page).locator(".nido-callout-kind")).toHaveText("Note");
  // The faint "Title" line, and the cursor in the body's empty line under it.
  await expect(callout(page).locator("[data-callout-title]")).toHaveText("");
  await page.keyboard.type("Bring water.", { delay: 30 });
  await expect(callout(page).locator("[data-callout-body] p:not([data-callout-title])")).toHaveText(
    "Bring water.",
  );
  await expect
    .poll(() => body(page, file))
    .toBe("Packing.\n\n> [!NOTE]\n> Bring water.\n\nLeave by eight.\n");

  // The visible gap is 20 px on both sides. The text above the callout already
  // contributes 8 px below the letters, and the text below contributes 6 px above them.
  const box = await callout(page).boundingBox();
  const above = await page.locator(".nido-page-content p", { hasText: "Packing." }).boundingBox();
  const below = await page
    .locator(".nido-page-content p", { hasText: "Leave by eight." })
    .boundingBox();
  if (!box || !above || !below) throw new Error("A block isn't on screen");
  expect(Math.round(box.y - (above.y + above.height))).toBe(12);
  expect(Math.round(below.y - (box.y + box.height))).toBe(14);

  // Undo takes back the words, then the callout, leaving the empty line it was added on.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect(callout(page)).toHaveCount(0);
  await expect.poll(() => body(page, file)).toBe("Packing.\n\nLeave by eight.\n");
});

test('"/warning" finds one Callout row, with its kind after it, which adds a warning', async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "callout-add-kind", "Trail notes\n");
  await endOf(page, "Trail notes");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/warning", { delay: 30 });
  const menu = page.getByRole("listbox", { name: "Block menu" });
  await expect(menu.getByRole("option")).toHaveCount(1);
  await expect(menu.getByRole("option", { name: "Callout, Warning" })).toHaveText("CalloutWarning");
  await page.keyboard.press("Enter");
  await expect(callout(page).locator(".nido-callout-kind")).toHaveText("Warning");
  await page.keyboard.type("The bridge is out.", { delay: 30 });
  await expect
    .poll(() => body(page, file))
    .toBe("Trail notes\n\n> [!WARNING]\n> The bridge is out.\n");
});

test("Backspace at the start of a callout's title turns it into its text in the file; one undo brings the callout back", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-to-text",
    "Plain above.\n\n> [!TIP] Before you go\n> Check the poles.\n\nAfter.\n",
  );
  await startOf(page, "Before you go");
  await page.keyboard.press("Backspace");
  await expect(callout(page)).toHaveCount(0);
  await expect
    .poll(() => body(page, file))
    .toBe("Plain above.\n\nBefore you go\n\nCheck the poles.\n\nAfter.\n");
  // The cursor is at the start of what was the title.
  await page.keyboard.type("Now: ", { delay: 30 });
  await expect
    .poll(() => body(page, file))
    .toBe("Plain above.\n\nNow: Before you go\n\nCheck the poles.\n\nAfter.\n");
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect(callout(page)).toHaveCount(1);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

const ID_LINE = "<!-- nido:block-id=01900000-0000-7000-8000-000000000abc -->";

/** ArrowUp from the start of `words` into a callout's empty title, once the editor has it. */
async function upToTitle(page: Page, words: string) {
  await startOf(page, words);
  await page.keyboard.press("ArrowUp");
  // The editor takes the key a moment after the browser moves the cursor.
  await expect.poll(() => cursorBlock(page)).toBe("");
}

for (const { name, file: named, callout: written, toTitle, after } of [
  {
    name: "a callout's title keeps the callout's ID line above it",
    file: "callout-to-text-id",
    callout: "> [!TIP] Before you go\n> Check the poles.\n",
    toTitle: async (page: Page) => startOf(page, "Before you go"),
    after: `${ID_LINE}\nBefore you go\n\nCheck the poles.\n`,
  },
  {
    name: "a callout's empty title keeps the callout's ID line above its first block",
    file: "callout-to-text-id-untitled",
    callout: "> [!TIP]\n> Check the poles.\n>\n> Pack the stakes.\n",
    toTitle: async (page: Page) => upToTitle(page, "Check the poles."),
    after: `${ID_LINE}\nCheck the poles.\n\nPack the stakes.\n`,
  },
  {
    name: "a callout's empty title with a table first saves the table, without the ID line",
    file: "callout-to-text-id-table",
    callout: "> [!NOTE]\n> | Poles | Stakes |\n> | --- | --- |\n> | 4 | 8 |\n>\n> Done.\n",
    toTitle: async (page: Page) => upToTitle(page, "Poles"),
    after: "| Poles | Stakes |\n| --- | --- |\n| 4 | 8 |\n\nDone.\n",
  },
]) {
  test(`Backspace at the start of ${name}`, async ({ page, nido }) => {
    const { file, opened } = await openPage(
      page,
      nido,
      named,
      `Plain above.\n\n${ID_LINE}\n${written}\nAfter.\n`,
    );
    await toTitle(page);
    await page.keyboard.press("Backspace");
    await expect(callout(page)).toHaveCount(0);
    await expect.poll(() => body(page, file)).toBe(`Plain above.\n\n${after}\nAfter.\n`);
    await page.keyboard.press(`${mod}+z`);
    await expect(callout(page)).toHaveCount(1);
    await expect.poll(() => saved(page, file)).toBe(opened);
  });
}

test('"> [!warning] " typed in an empty line makes a warning, and what\'s typed next goes in its body in the file', async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "callout-typed", "Trail notes\n");
  await endOf(page, "Trail notes");
  await page.keyboard.press("Enter");
  await page.keyboard.type("> [!Warning] ", { delay: 30 });
  await expect(callout(page).locator(".nido-callout-kind")).toHaveText("Warning");
  await expect(callout(page).locator("[data-callout-title]")).toHaveText("");
  await page.keyboard.type("The bridge is out.", { delay: 30 });
  await expect
    .poll(() => body(page, file))
    .toBe("Trail notes\n\n> [!WARNING]\n> The bridge is out.\n");
});
