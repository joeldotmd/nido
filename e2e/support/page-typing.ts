import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Page, Response } from "@playwright/test";
import { expect } from "./fixtures.js";
import { openInExplorer } from "./workspace.js";

/** Typing in a Page in a journey: opening one ready for keys, the cursor, and waiting for saves. */

/**
 * Writes a Page, `name` in `folder`, opens it, and waits until opening it has written its ID;
 * answers its text then.
 */
export async function openPage(
  page: Page,
  nido: { at(...parts: string[]): string; nestPath: string },
  folder: string,
  text: string,
  name = "notes.md",
): Promise<{ file: string; opened: string }> {
  await mkdir(nido.at("inbox", folder), { recursive: true });
  const file = nido.at("inbox", folder, name);
  await writeFile(file, text);
  // Opening the Page writes its ID into it, and the Page is read again: keys pressed while the
  // editor takes that read would land in the wrong place, so the journey waits for it.
  let readWithId = false;
  const onResponse = async (response: Response) => {
    if (!response.url().includes("/items/document?")) return;
    const body: unknown = await response.json().catch(() => null);
    if (typeof body === "object" && body !== null && "text" in body) {
      if (typeof body.text === "string" && /^\s+id: \S+$/m.test(body.text)) readWithId = true;
    }
  };
  page.on("response", onResponse);
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", folder, name);
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
  await expect.poll(() => readWithId).toBe(true);
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  page.off("response", onResponse);
  return { file, opened: await readFile(file, "utf8") };
}

/** The file's text once a save has written what's shown: the bar says "Saved" again. */
export async function saved(page: Page, file: string): Promise<string> {
  // After a failed save, "Saved" shows twice: the word, and its announcement for screen readers.
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  return readFile(file, "utf8");
}

/**
 * Return the editor's own selection, not the browser's: each end's block text and offset, or null
 * without one. Journeys check it before continuing because a late Page ID can replace the document
 * and browser input can precede editor updates.
 */
export const editorSelection = (page: Page) =>
  page.evaluate(`(() => {
    const selection = document.querySelector(".nido-page-content .ProseMirror")?.editor?.state
      .selection;
    if (!selection) return null;
    const end = (place) => ({ text: place.parent.textContent, offset: place.parentOffset });
    return { from: end(selection.$from), to: end(selection.$to) };
  })()`);

/** The text of the block the editor's cursor is in; null before the editor has a selection. */
export async function cursorBlock(page: Page): Promise<string | null> {
  const text: unknown = await page.evaluate(`(() =>
    document.querySelector(".nido-page-content .ProseMirror")?.editor?.state.selection.$from.parent
      .textContent ?? null)()`);
  return typeof text === "string" ? text : null;
}

/**
 * ProseMirror checks the selection 20 ms after focus and can restore an older selection
 * if the test has already pressed keys. Queue a second 20 ms timer so that check runs first.
 */
const focusChecked = (page: Page) =>
  page.evaluate("new Promise((resolve) => setTimeout(resolve, 20))");

/** Puts the cursor at the end of the block saying `words`, as the editor has it. */
export async function endOf(page: Page, words: string) {
  await expect(async () => {
    await page.locator(".nido-page-content").getByText(words, { exact: true }).click();
    await page.keyboard.press("End");
    const end = { text: words, offset: words.length };
    expect(await editorSelection(page)).toEqual({ from: end, to: end });
  }).toPass({ timeout: 10_000 });
  await focusChecked(page);
}

/** Select the entire block and check the selection in the editor before typing. */
export async function selectBlock(page: Page, words: string) {
  // An editor update can undo Shift+Home before the editor registers the selection.
  // Poll briefly before pressing the keys again. A one-second pause between edits
  // can cause the first change to save on its own.
  const whole = { from: { text: words, offset: 0 }, to: { text: words, offset: words.length } };
  await expect(async () => {
    await endOf(page, words);
    await page.keyboard.press("Shift+Home");
    await expect
      .poll(() => editorSelection(page), { timeout: 1_000, intervals: [10, 20, 50] })
      .toEqual(whole);
  }).toPass({ timeout: 10_000 });
}

/** Puts the cursor at the start of the block saying `words`, as the editor has it. */
export async function startOf(page: Page, words: string) {
  await endOf(page, words);
  await page.keyboard.press("Home");
  const start = { text: words, offset: 0 };
  await expect.poll(() => editorSelection(page)).toEqual({ from: start, to: start });
}

export const mod = process.platform === "darwin" ? "Meta" : "Control";
