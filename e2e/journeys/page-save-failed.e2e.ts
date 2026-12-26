import { chmod, readFile } from "node:fs/promises";
import {
  cursorBlock,
  editorSelection,
  endOf,
  mod,
  openPage,
  saved,
  startOf,
} from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * A save that fails keeps the text and tries again, through the real API and Core, on files in the
 * worker's sample Home. Each journey uses a folder of its own.
 */

const saves = "**/items/document/edits";

test("a save the API can't take keeps the text, counts down to the next try, and saves once it can", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "save-down", "# Notes\n\nFirst words.\n");
  await page.route(saves, (route) => route.abort("connectionrefused"));

  await endOf(page, "First words.");
  await page.keyboard.type(" Kept.");
  const failed = page.getByRole("dialog", { name: "Unable to save “notes.md”" });
  await expect(failed).toContainText(/Trying again in \d+ seconds?\./);
  await expect(page.getByText("Not saved", { exact: true }).first()).toBeVisible();
  expect(await readFile(file, "utf8")).not.toContain("Kept.");

  // The next try goes through: the toast goes, and the file has the text.
  await page.unroute(saves);
  await expect.poll(() => saved(page, file), { timeout: 15_000 }).toContain("First words. Kept.\n");
  await expect(failed).toBeHidden();
});

test("typing in a list while the API is down: the items and the split wait, and save as typed once it can", async ({
  page,
  nido,
}) => {
  const list = "- a\n- b\n- c\n\nAfter.\n";
  const { file, opened } = await openPage(page, nido, "save-down-list", list);
  await page.route(saves, (route) => route.abort("connectionrefused"));

  // A new item, then Enter twice and words: the list splits around them.
  await endOf(page, "a");
  await page.keyboard.press("Enter");
  await page.keyboard.type("a2");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("mid");
  const failed = page.getByRole("dialog", { name: "Unable to save “notes.md”" });
  await expect(failed).toContainText(/Trying again in \d+ seconds?\./);
  expect(await readFile(file, "utf8")).toBe(opened);

  await page.unroute(saves);
  await expect
    .poll(() => saved(page, file), { timeout: 15_000 })
    .toBe(opened.replace(list, "- a\n- a2\n\nmid\n\n- b\n- c\n\nAfter.\n"));
  await expect(failed).toBeHidden();
  await expect(page.locator(".nido-page-content .ProseMirror > *")).toHaveText([
    "aa2",
    "mid",
    "bc",
    "After.",
  ]);
});

test("Ctrl/⌘+S tries again at once instead of waiting", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "save-retry-key", "Some words.\n");
  await page.route(saves, (route) => route.abort("connectionrefused"));
  await endOf(page, "Some words.");
  await page.keyboard.type(" More.");
  await expect(page.getByRole("dialog", { name: /Unable to save/ })).toBeVisible();
  // Waits out the 2s try, so the next one is 5s away.
  await expect(page.getByRole("dialog", { name: /Unable to save/ })).toContainText(
    /Trying again in [345] seconds\./,
    { timeout: 10_000 },
  );

  await page.unroute(saves);
  await page.keyboard.press(`${mod}+s`);
  await expect.poll(() => saved(page, file), { timeout: 3_000 }).toContain("Some words. More.\n");
});

test("leaving the Page right after typing saves at once", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "save-leave", "Before leaving.\n");
  await endOf(page, "Before leaving.");
  await page.keyboard.type(" Typed.");
  // Another item, at once: well within the second a save waits for.
  await page.getByRole("link", { name: "inbox", exact: true }).first().click();
  await expect
    .poll(() => readFile(file, "utf8"), { timeout: 3_000 })
    .toContain("Before leaving. Typed.\n");
});

test("a read-only file asks first, and 'Save anyway' saves it", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "save-read-only", "Read-only words.\n");
  await chmod(file, 0o444);
  try {
    await endOf(page, "Read-only words.");
    await page.keyboard.type(" Anyway.");
    const failed = page.getByRole("dialog", { name: "Unable to save “notes.md”" });
    await expect(failed).toContainText("This file is read-only.");
    await failed.getByRole("button", { name: "Save anyway" }).click();
    await expect.poll(() => saved(page, file)).toContain("Read-only words. Anyway.\n");
    await expect(failed).toBeHidden();
  } finally {
    await chmod(file, 0o644);
  }
});

test("a block Core refuses keeps its words, marked as a conflict, and the rest saves, beside it too", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "save-refused", "One.\n\nBetween.\n\nTwo.\n");
  // Core refuses the edit to the second paragraph once, as it would one that no longer fits.
  let refusedOnce = false;
  await page.route(saves, async (route) => {
    const body: unknown = route.request().postDataJSON();
    const edits: unknown[] =
      typeof body === "object" && body !== null && "edits" in body && Array.isArray(body.edits)
        ? body.edits
        : [];
    // The edit that replaces the third top-level block, "Two."; "Between." keeps it apart.
    const second = edits.findIndex(
      (edit) => typeof edit === "object" && edit !== null && "from" in edit && edit.from === 2,
    );
    if (!refusedOnce && second >= 0) {
      refusedOnce = true;
      await route.fulfill({
        json: {
          status: "refused",
          refused: [{ edit: second, reason: "malformed", message: "No." }],
        },
      });
      return;
    }
    await route.continue();
  });
  await endOf(page, "One.");
  await page.keyboard.type(" A");
  await endOf(page, "Two.");
  await page.keyboard.type(" B");

  const failed = page.getByRole("dialog", { name: "Unable to save “notes.md”" });
  await expect(failed).toContainText(
    "Another device, an agent or someone else edited this block at the same time.",
  );
  const mark = page.locator(".nido-not-saved");
  await expect(mark).toHaveText("Two. B");
  // Its tag says why, and its tooltip gives the toast's sentence.
  const tag = page.getByRole("button", { name: "Conflict", exact: true });
  await tag.hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    "Another device, an agent or someone else edited this block at the same time.",
  );
  await expect.poll(() => readFile(file, "utf8")).toContain("One. A\n");
  expect(await readFile(file, "utf8")).not.toContain("Two. B");

  // Typed right above the refused block: it saves on its own, while the refused one waits, marked.
  await endOf(page, "Between.");
  await page.keyboard.type(" C");
  await expect.poll(() => readFile(file, "utf8")).toContain("Between. C\n");
  expect(await readFile(file, "utf8")).not.toContain("Two. B");
  await expect(mark).toHaveText("Two. B");

  // Saving again, now taken: the mark and the toast go.
  await page.keyboard.press(`${mod}+s`);
  await expect.poll(() => saved(page, file)).toContain("Two. B\n");
  await expect(mark).toHaveCount(0);
  await expect(failed).toBeHidden();
});

test("a refused new paragraph waits, and what's typed beside it saves without copying a block", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "save-refused-new", "One.\n\nTwo.\n\nThree.\n");
  // Core refuses the edit that adds the new paragraph, once.
  let refusedOnce = false;
  await page.route(saves, async (route) => {
    const body: unknown = route.request().postDataJSON();
    const edits: unknown[] =
      typeof body === "object" && body !== null && "edits" in body && Array.isArray(body.edits)
        ? body.edits
        : [];
    const adding = edits.findIndex((edit) => JSON.stringify(edit).includes("NEW para"));
    if (!refusedOnce && adding >= 0) {
      refusedOnce = true;
      await route.fulfill({
        json: {
          status: "refused",
          refused: [{ edit: adding, reason: "malformed", message: "No." }],
        },
      });
      return;
    }
    await route.continue();
  });
  await endOf(page, "One.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("NEW para");
  const mark = page.locator(".nido-not-saved");
  await expect(mark).toHaveText("NEW para");

  // Words in the block below, then in the block above: each saves, and nothing else is written.
  const count = (text: string, words: string) => text.split(words).length - 1;
  await endOf(page, "Two.");
  await page.keyboard.type(" b");
  await expect.poll(() => readFile(file, "utf8")).toContain("Two. b\n");
  await endOf(page, "One.");
  await page.keyboard.type(" a");
  await expect.poll(() => readFile(file, "utf8")).toContain("One. a\n");
  const text = await readFile(file, "utf8");
  expect(count(text, "One.")).toBe(1);
  expect(text).not.toContain("NEW para");
  await expect(mark).toHaveText("NEW para");

  // Ctrl/⌘+S saves it, in its place.
  await page.keyboard.press(`${mod}+s`);
  await expect.poll(() => saved(page, file)).toMatch(/One\. a\n\nNEW para\n\nTwo\. b\n\nThree\.\n/);
  await expect(mark).toHaveCount(0);
});

test("a refused paragraph added above a block, then the block refused too: what's typed elsewhere saves, and the file keeps every block", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "save-refused-above", "One.\n\nTwo.\n\nThree.\n");
  // Core refuses, once each, the edit that adds the new paragraph and the edit to "Two.".
  const refuseOnce = new Set(["NEW above", "Two. too"]);
  await page.route(saves, async (route) => {
    const body: unknown = route.request().postDataJSON();
    const edits: unknown[] =
      typeof body === "object" && body !== null && "edits" in body && Array.isArray(body.edits)
        ? body.edits
        : [];
    const refused = edits.flatMap((edit, index) => {
      const words = [...refuseOnce].find((word) => JSON.stringify(edit).includes(word));
      return words === undefined ? [] : [{ edit: index, words }];
    });
    if (refused.length > 0) {
      refused.forEach(({ words }) => refuseOnce.delete(words));
      await route.fulfill({
        json: {
          status: "refused",
          refused: refused.map(({ edit }) => ({ edit, reason: "malformed", message: "No." })),
        },
      });
      return;
    }
    await route.continue();
  });
  const at = (text: string, offset: number) => ({
    from: { text, offset },
    to: { text, offset },
  });
  // Enter at the start of "Two.", then up into the new paragraph above it; each key waits until
  // the editor has the cursor where it should be.
  await endOf(page, "Two.");
  await page.keyboard.press("Home");
  await expect.poll(() => editorSelection(page)).toEqual(at("Two.", 0));
  await page.keyboard.press("Enter");
  await expect.poll(() => editorSelection(page)).toEqual(at("Two.", 0));
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => editorSelection(page)).toEqual(at("", 0));
  await page.keyboard.type("NEW above");
  const marks = page.locator(".nido-not-saved");
  await expect(marks).toHaveText(["NEW above"]);

  // "Two." itself, refused too.
  await endOf(page, "Two.");
  await page.keyboard.type(" too");
  await expect(marks).toHaveText(["NEW above", "Two. too"]);

  // Words in another block: they save, and the file keeps "Two." once, as it was.
  const count = (text: string, words: string) => text.split(words).length - 1;
  await endOf(page, "Three.");
  await page.keyboard.type(" c");
  await expect.poll(() => readFile(file, "utf8")).toContain("Three. c\n");
  const text = await readFile(file, "utf8");
  expect(text).toMatch(/One\.\n\nTwo\.\n\nThree\. c\n/);
  expect(count(text, "Two.")).toBe(1);
  await expect(marks).toHaveText(["NEW above", "Two. too"]);

  // Ctrl/⌘+S saves both, in their places.
  await page.keyboard.press(`${mod}+s`);
  await expect
    .poll(() => saved(page, file))
    .toMatch(/One\.\n\nNEW above\n\nTwo\. too\n\nThree\. c\n/);
  await expect(marks).toHaveCount(0);
});

// Block saves until the paragraph and the new first item are ready to save together. After the
// retry, the paragraph should still sit above the list.
test("a paragraph typed right before a list and a new first item, saved together: each stays as typed", async ({
  page,
  nido,
}) => {
  const list = "Intro.\n\n- A stays.\n- B stays.\n\nEnd.\n";
  const { file, opened } = await openPage(page, nido, "save-down-before-list", list);
  await page.route(saves, (route) => route.abort("connectionrefused"));

  await endOf(page, "Intro.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Put in by me.");
  await startOf(page, "A stays.");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => cursorBlock(page)).toBe("");
  await page.keyboard.type("Top mine.");
  const failed = page.getByRole("dialog", { name: "Unable to save “notes.md”" });
  await expect(failed).toContainText(/Trying again in \d+ seconds?\./);
  expect(await readFile(file, "utf8")).toBe(opened);

  await page.unroute(saves);
  await expect
    .poll(() => saved(page, file), { timeout: 15_000 })
    .toBe(
      opened.replace(
        list,
        "Intro.\n\nPut in by me.\n\n- Top mine.\n- A stays.\n- B stays.\n\nEnd.\n",
      ),
    );
  await expect(page.locator(".nido-page-content .ProseMirror > *")).toHaveText([
    "Intro.",
    "Put in by me.",
    "Top mine.A stays.B stays.",
    "End.",
  ]);
});
