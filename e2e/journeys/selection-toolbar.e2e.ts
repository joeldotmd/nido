import type { Page } from "@playwright/test";
import { editorSelection, openPage, saved } from "../support/page-typing.js";
import { expect, layout, test } from "../support/fixtures.js";

/**
 * The selection toolbar in a Page, through the real API and Core, on files in the worker's sample
 * Home. Each journey uses a folder of its own, since journeys in a worker share the Home.
 */

const LINE = "Saturday is for the old town and the castle.";
const NEXT = "The day before, book the tram tickets.";
const PAGE = `# Trip

${LINE}

${NEXT}

\`\`\`ts
let a = 1;
\`\`\`

<div>Shown as source</div>
`;

const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Text styles" });
const button = (page: Page, name: string) => toolbar(page).getByRole("button", { name });
const NAMES = ["Bold", "Italic", "Underline", "Strikethrough", "Code", "Link"];

/**
 * Retry keyboard selection until the editor has the requested words. Loading the Page ID can
 * replace the document mid-selection. Wait after each attempt because slow machines can lag behind
 * the last keystrokes.
 */
async function select(page: Page, text: string, words: string, through = words) {
  const from = text.indexOf(words);
  const to = text.indexOf(through) + through.length;
  await expect(async () => {
    await editor(page).getByText(text, { exact: true }).click();
    await page.keyboard.press("Home");
    for (let i = 0; i < from; i++) await page.keyboard.press("ArrowRight");
    for (let i = from; i < to; i++) await page.keyboard.press("Shift+ArrowRight");
    await expect
      .poll(() => editorSelection(page), { timeout: 5_000 })
      .toEqual({ from: { text, offset: from }, to: { text, offset: to } });
  }).toPass({ timeout: 30_000 });
}

/** The selected text's first line on screen, and the bottom of its last. */
const selectedBoxes = (page: Page) =>
  page.evaluate(() => {
    const boxes = [...(window.getSelection()?.getRangeAt(0).getClientRects() ?? [])].filter(
      (box) => box.width > 0,
    );
    const first = boxes[0];
    if (!first) return null;
    return {
      left: first.left,
      right: first.right,
      top: first.top,
      lineBottom: first.bottom,
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
  });

/** Where the toolbar sits, and its center. */
async function toolbarBox(page: Page) {
  const box = await toolbar(page).boundingBox();
  if (!box) throw new Error("No toolbar on screen");
  return { ...box, center: box.x + box.width / 2 };
}

test("selected words get the toolbar centered over them; it goes with the selection", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "toolbar-show", PAGE);
  await select(page, LINE, "old town");
  await expect(toolbar(page)).toBeVisible();
  expect(
    await toolbar(page)
      .getByRole("button")
      .evaluateAll((all) => all.map((b) => b.ariaLabel)),
  ).toEqual(NAMES);
  // A divider before "Link".
  await expect(toolbar(page).getByRole("separator")).toHaveCount(1);
  const words = await selectedBoxes(page);
  const box = await toolbarBox(page);
  if (!words) throw new Error("Nothing selected");
  expect(Math.abs(box.center - (words.left + words.right) / 2)).toBeLessThan(2);
  expect(box.y + box.height).toBeLessThanOrEqual(words.top);
  expect(words.top - (box.y + box.height)).toBeLessThan(12);

  // The cursor alone: no toolbar.
  await page.keyboard.press("ArrowRight");
  await expect(toolbar(page)).toBeHidden();
  // A selection by the pointer shows it once the button is up.
  const word = editor(page).getByText(NEXT, { exact: true });
  const line = await word.boundingBox();
  if (!line) throw new Error("No line on screen");
  await page.mouse.move(line.x + 2, line.y + line.height / 2);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2, { steps: 5 });
  await expect(toolbar(page)).toBeHidden();
  await page.mouse.up();
  await expect(toolbar(page)).toBeVisible();
  // A click away takes the selection, and the toolbar with it.
  await editor(page).getByText(LINE, { exact: true }).click();
  await expect(toolbar(page)).toBeHidden();
});

test("each button switches its style, and a style that's on has the gray circle", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "toolbar-styles", PAGE);
  await select(page, LINE, "old town");
  await button(page, "Bold").click();
  await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Italic")).toHaveAttribute("aria-pressed", "false");
  const gray = await button(page, "Bold").evaluate((b) => getComputedStyle(b).backgroundColor);
  const clear = await button(page, "Italic").evaluate((b) => getComputedStyle(b).backgroundColor);
  expect(gray).not.toBe(clear);
  await button(page, "Italic").click();
  // Two on at once.
  await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Italic")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("old town", "***old town***"));
  // The selection stayed: off again.
  await button(page, "Bold").click();
  await button(page, "Italic").click();
  await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "false");
  await button(page, "Underline").click();
  await expect(button(page, "Underline")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("old town", "<u>old town</u>"));
  await button(page, "Underline").click();
  await button(page, "Strikethrough").click();
  await expect(button(page, "Strikethrough")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("old town", "~~old town~~"));
  await button(page, "Strikethrough").click();
  await button(page, "Code").click();
  await expect(button(page, "Code")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("old town", "`old town`"));
  await expect(editor(page)).toBeFocused();
});

test("underlined words keep the text's color, with a link's line under them", async ({
  page,
  nido,
}) => {
  await openPage(
    page,
    nido,
    "toolbar-underline-look",
    "Saturday is for the <u>old town</u> and the [castle](https://example.com/castle).\n",
  );
  const line = (selector: string) =>
    editor(page)
      .locator(selector)
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          color: style.color,
          line: style.textDecorationLine,
          offset: style.textUnderlineOffset,
          thickness: style.textDecorationThickness,
        };
      });
  const words = await line("p");
  const underlined = await line("u");
  const link = await line("a");
  expect(underlined.line).toBe("underline");
  expect(underlined.color).toBe(words.color);
  expect(underlined.color).not.toBe(link.color);
  expect(underlined.offset).toBe(link.offset);
  expect(underlined.thickness).toBe(link.thickness);
});

test("each tooltip shows the button's name and its key", async ({ page, nido }) => {
  await openPage(page, nido, "toolbar-tooltips", PAGE);
  await select(page, LINE, "old town");
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform));
  const keys = mac
    ? ["⌘B", "⌘I", "⌘U", "⇧⌘S", "⌘E", "⌘K"]
    : ["Ctrl+B", "Ctrl+I", "Ctrl+U", "Ctrl+Shift+S", "Ctrl+E", "Ctrl+K"];
  for (const [index, name] of NAMES.entries()) {
    await button(page, name).hover();
    const tip = page.getByRole("tooltip").filter({ hasText: name });
    await expect(tip).toContainText(keys[index] ?? "");
  }
});

test("over a longer selection it sits above the first line; at the Page's top, under the text", async ({
  page,
  nido,
}) => {
  const more = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}.`).join("\n\n");
  await openPage(page, nido, "toolbar-place", `${PAGE}\n${more}\n`);
  // From the first block into the next.
  await select(page, LINE, "castle.");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(toolbar(page)).toBeVisible();
  const words = await selectedBoxes(page);
  const box = await toolbarBox(page);
  if (!words) throw new Error("Nothing selected");
  expect(Math.abs(box.center - (words.left + words.right) / 2)).toBeLessThan(2);
  expect(box.y + box.height).toBeLessThanOrEqual(words.top);

  // Scrolled to the top of what shows, the line has no room above it.
  await select(page, NEXT, "tram tickets");
  await editor(page)
    .getByText(NEXT, { exact: true })
    .evaluate((line) => line.scrollIntoView({ block: "start" }));
  await expect(async () => {
    const text = await selectedBoxes(page);
    const under = await toolbarBox(page);
    if (!text) throw new Error("Nothing selected");
    expect(under.y).toBeGreaterThanOrEqual(text.bottom);
    expect(Math.abs(under.center - (text.left + text.right) / 2)).toBeLessThan(2);
  }).toPass({ timeout: 5_000 });

  // Selected on to the Page's end, past the window's bottom: under the first line, in sight.
  await page.keyboard.press("ControlOrMeta+Shift+End");
  // Wait for the editor to read the selection. Otherwise it can scroll back to the Page's
  // end after we bring the first line into view, hiding the toolbar.
  await expect
    .poll(() => editorSelection(page))
    .toEqual({
      from: { text: NEXT, offset: NEXT.indexOf("tram") },
      to: { text: "Line 40.", offset: 8 },
    });
  await editor(page)
    .getByText(NEXT, { exact: true })
    .evaluate((line) => line.scrollIntoView({ block: "start" }));
  await expect(async () => {
    const text = await selectedBoxes(page);
    const under = await toolbarBox(page);
    if (!text) throw new Error("Nothing selected");
    expect(text.bottom).toBeGreaterThan(page.viewportSize()?.height ?? 0);
    expect(under.y).toBeGreaterThanOrEqual(text.lineBottom);
    expect(under.y - text.lineBottom).toBeLessThan(12);
  }).toPass({ timeout: 5_000 });
});

test("while the selected words are dragged, no toolbar; after the drop, over them", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "toolbar-drag", PAGE);
  await select(page, LINE, "old town");
  await expect(toolbar(page)).toBeVisible();
  const words = await selectedBoxes(page);
  const target = await editor(page).getByText(NEXT, { exact: true }).boundingBox();
  if (!words || !target) throw new Error("Nothing selected");
  await page.mouse.move((words.left + words.right) / 2, (words.top + words.lineBottom) / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width - 4, target.y + target.height / 2, { steps: 10 });
  await expect(toolbar(page)).toBeHidden();
  await page.mouse.move(target.x + target.width - 2, target.y + target.height / 2, { steps: 2 });
  await expect(toolbar(page)).toBeHidden();
  await page.mouse.up();
  await expect(editor(page).getByText(/tram tickets\.?old town/)).toBeVisible();
  await expect(toolbar(page)).toBeVisible();

  // A whole block's text dragged away: its text is built again where it was, and the toolbar
  // still comes back over the dropped words.
  const moved = `${NEXT}old town`;
  await select(page, moved, moved);
  const whole = await selectedBoxes(page);
  const into = await editor(page).getByText("Trip", { exact: true }).boundingBox();
  if (!whole || !into) throw new Error("Nothing selected");
  await page.mouse.move(whole.left + 20, (whole.top + whole.lineBottom) / 2);
  await page.mouse.down();
  await page.mouse.move(into.x + into.width - 2, into.y + into.height / 2, { steps: 10 });
  await expect(toolbar(page)).toBeHidden();
  await page.mouse.up();
  await expect(toolbar(page)).toBeVisible();
});

test("the toolbar follows the Page when the side panels hide in a wide window", async ({
  page,
  nido,
}) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await openPage(page, nido, "toolbar-wide", PAGE);
  await select(page, LINE, "old town");
  await expect(toolbar(page)).toBeVisible();
  const centered = async () => {
    const words = await selectedBoxes(page);
    const box = await toolbarBox(page);
    if (!words) throw new Error("Nothing selected");
    expect(Math.abs(box.center - (words.left + words.right) / 2)).toBeLessThan(2);
    return words.left;
  };
  const before = await centered();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(async () => {
    expect(await centered()).not.toBe(before);
  }).toPass({ timeout: 5_000 });
});

test("while the selected words are scrolled out of sight, the toolbar waits hidden", async ({
  page,
  nido,
}) => {
  const more = Array.from({ length: 60 }, (_, index) => `Line ${index + 1}.`).join("\n\n");
  await openPage(page, nido, "toolbar-scroll", `${PAGE}\n${more}\n`);
  await select(page, LINE, "old town");
  await expect(toolbar(page)).toBeVisible();
  const scroller = editor(page).getByText("Line 1.", { exact: true });
  await scroller.hover();
  await page.mouse.wheel(0, 600);
  await expect(editor(page).getByText(LINE, { exact: true })).not.toBeInViewport();
  await expect(toolbar(page)).toBeHidden();
  // Nothing of it shows over the bars above the Page.
  const tab = await page.getByRole("tab", { selected: true }).first().boundingBox();
  if (!tab) throw new Error("No tab on screen");
  const over = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest("[role=toolbar]") !== null,
    { x: tab.x + tab.width / 2, y: tab.y + tab.height / 2 },
  );
  expect(over).toBe(false);
  await page.mouse.wheel(0, -600);
  await expect(toolbar(page)).toBeVisible();
});

test('"Link" closes the toolbar and opens the Link box under the text', async ({ page, nido }) => {
  const { file, opened } = await openPage(page, nido, "toolbar-link", PAGE);
  await select(page, NEXT, "tram tickets");
  const words = await selectedBoxes(page);
  await button(page, "Link").click();
  await expect(toolbar(page)).toBeHidden();
  const box = page.locator("[data-slot=popover]");
  const field = box.getByRole("textbox", { name: "Link" });
  await expect(field).toBeFocused();
  const boxPlace = await box.boundingBox();
  expect(boxPlace && words && boxPlace.y >= words.bottom).toBe(true);
  await page.keyboard.type("www.example.com/tram");
  await box.getByRole("button", { name: "Apply" }).click();
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("tram tickets", "[tram tickets](https://www.example.com/tram)"));
  // The link is on for the linked text.
  await select(page, NEXT, "tram tickets");
  await expect(button(page, "Link")).toHaveAttribute("data-on", "true");
});

test("no toolbar where no style can go: a code block, a block shown as source", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "toolbar-none", PAGE);
  await select(page, "let a = 1;", "let a");
  await page.waitForTimeout(200);
  await expect(toolbar(page)).toBeHidden();
  // A block shown as source is selected whole.
  await select(page, LINE, "old town");
  await expect(toolbar(page)).toBeVisible();
  await editor(page).locator("[data-opaque]").click();
  await expect(toolbar(page)).toBeHidden();
});

test("no toolbar on a Page that can't be typed in", async ({ page, nido }) => {
  await openPage(page, nido, "toolbar-trashed", PAGE);
  const trash = `${nido.webUrl}/v1/nests/${nido.personal.id}/trash`;
  const trashed = await page.request.post(trash, {
    data: { path: "inbox/toolbar-trashed/notes.md" },
  });
  expect(trashed.ok()).toBe(true);
  try {
    const shown = page.locator(".nido-page-content .ProseMirror[contenteditable=false]");
    await expect(shown).toBeVisible();
    await shown.getByText(LINE, { exact: true }).dblclick();
    await page.waitForTimeout(200);
    await expect(toolbar(page)).toBeHidden();
  } finally {
    // Leaves the trash as it found it, for the Trash journeys on the same Home.
    const { entries }: { entries: { id: string; path: string | null }[] } = await (
      await page.request.get(trash)
    ).json();
    for (const entry of entries) {
      if (!entry.path?.startsWith("inbox/toolbar-trashed/")) continue;
      await page.request.delete(`${trash}/${entry.id}`, { data: { confirmed: true } });
    }
  }
});

test("not on a touch screen", layout, async ({ page, nido }) => {
  await openPage(page, nido, "toolbar-touch", PAGE);
  const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  // The phone size is a touch screen; the tablet size is a narrow desktop window.
  expect(touch).toBe(test.info().project.name === "phone");
  await select(page, LINE, "old town");
  if (touch) {
    await page.waitForTimeout(200);
    await expect(toolbar(page)).toBeHidden();
  } else {
    await expect(toolbar(page)).toBeVisible();
  }
});
