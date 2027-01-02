import type { Locator, Page } from "@playwright/test";
import { endOf, openPage, saved, startOf } from "../support/page-typing.js";
import { expect, layout, test } from "../support/fixtures.js";
import { editorTitle, openInExplorer, pickMode } from "../support/workspace.js";

/**
 * The "/" menu in a Page, through the real API and Core, on files in the worker's sample Home.
 * Each journey uses a folder of its own, since journeys in a worker share the Home.
 */

const PAGE = "Saturday is for the old town.\n";

const menu = (page: Page) => page.getByRole("listbox", { name: "Block menu" });
const option = (page: Page, name: string) => menu(page).getByRole("option", { name, exact: true });
const rowNames = (page: Page) =>
  menu(page)
    .getByRole("option")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")));
/** Whether the typed "/" shows above the menu, with no part of it under the menu. */
const slashAboveMenu = async (page: Page) => {
  const slash = await page.locator(".nido-slash-typed").boundingBox();
  const box = await menu(page).boundingBox();
  return slash !== null && box !== null && slash.y + slash.height <= box.y;
};
const tinted = (page: Page) =>
  page.locator(".nido-page-content .nido-slash-typed").allTextContents();

/** Opens the Page and puts the cursor in a new, empty block under its line. */
async function emptyBlock(page: Page, nido: Parameters<typeof openPage>[1], folder: string) {
  const opened = await openPage(page, nido, folder, PAGE);
  await endOf(page, "Saturday is for the old town.");
  await page.keyboard.press("Enter");
  return opened;
}

/**
 * Makes the visible part of the window shorter by a keyboard's height while something takes
 * typing, as a phone's on-screen keyboard does; an emulated phone has no keyboard of its own.
 */
async function withKeyboard(page: Page) {
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });
    const measure = () => {
      const typing =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.isContentEditable
          : false;
      viewport.height = window.innerHeight - (typing ? 300 : 0);
      viewport.dispatchEvent(new Event("resize"));
    };
    measure();
    document.addEventListener("focusin", measure, true);
    document.addEventListener("focusout", () => setTimeout(measure), true);
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  });
}

test('"/" in an empty block opens the menu: ten rows with icons, keys, and a tinted "/"', async ({
  page,
  nido,
}) => {
  await emptyBlock(page, nido, "slash-open");
  await page.keyboard.type("/");
  await expect(menu(page)).toBeVisible();
  expect(await rowNames(page)).toEqual([
    "Text",
    "Headings",
    "Bulleted list",
    "Numbered list",
    "To-do",
    "Quote",
    "Code block",
    "Divider",
    "Table",
    "Callout",
  ]);
  await expect(menu(page).getByRole("separator")).toHaveCount(3);
  for (const name of ["Text", "Bulleted list", "Quote", "Divider", "Table", "Callout"]) {
    await expect(option(page, name).locator("svg").first()).toBeVisible();
  }
  await expect(option(page, "Text")).toHaveAttribute("aria-selected", "true");
  await expect(option(page, "Text")).toContainText(/(Ctrl\+Alt\+0|⌥⌘0)$/);
  await expect(option(page, "Code block")).toContainText(/(Ctrl\+Alt\+C|⌥⌘C)$/);
  expect(await option(page, "Divider").textContent()).toBe("Divider");
  // The menu opens under the "/", lined up a little left of it.
  const slash = await page.locator(".nido-slash-typed").boundingBox();
  const box = await menu(page).boundingBox();
  expect(box && slash && box.y - (slash.y + slash.height)).toBeGreaterThan(0);
  expect(box && slash && Math.abs(box.x - (slash.x - 8))).toBeLessThan(3);
  expect(await tinted(page)).toEqual(["/"]);

  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  expect(await tinted(page)).toEqual([]);
  await page.keyboard.type("x");
  await expect(menu(page)).toBeHidden();
});

test("each row previews its block: code, quote, divider; the lists show their name only", async ({
  page,
  nido,
}) => {
  await emptyBlock(page, nido, "slash-previews");
  await page.keyboard.type("/");
  const name = (row: string) => option(page, row).locator("[data-slot=slash-row-name]");
  const style = (row: string, property: string) =>
    name(row).evaluate(
      (element, which) => getComputedStyle(element).getPropertyValue(which),
      property,
    );
  expect(await style("Code block", "font-family")).toMatch(/mono/i);
  expect(await style("Quote", "border-inline-start-width")).toBe("3px");
  await expect(name("Divider").locator("[aria-hidden]")).toBeVisible();
  expect(await style("Headings", "font-weight")).toBe("600");
  // Every row is 14px; the code chip is a little smaller, set in the code font.
  const sizes = await menu(page)
    .getByRole("option")
    .evaluateAll((rows) => rows.map((row) => getComputedStyle(row).fontSize));
  expect(sizes).toEqual(Array(10).fill("14px"));
  for (const list of ["Bulleted list", "Numbered list", "To-do"]) {
    expect(await name(list).evaluate((element) => element.children.length)).toBe(0);
  }
});

test("the arrow keys and Enter pick a row, which makes its block in place of the typed letters", async ({
  page,
  nido,
}) => {
  const { file, opened } = await emptyBlock(page, nido, "slash-keys");
  await page.keyboard.type("/");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(option(page, "Bulleted list")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type("Buy milk");
  await expect.poll(() => saved(page, file)).toBe(`${opened}\n- Buy milk\n`);
});

test('"Headings" opens the six at its side, by key and by click, and they step down in size', async ({
  page,
  nido,
}) => {
  const { file, opened } = await emptyBlock(page, nido, "slash-headings");
  await page.keyboard.type("/");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const six = menu(page).getByRole("group", { name: "Headings" });
  await expect(six).toBeVisible();
  await expect(option(page, "Heading 1")).toHaveAttribute("aria-selected", "true");
  const sideBox = await six.boundingBox();
  const sizes = await six
    .getByRole("option")
    .evaluateAll((rows) =>
      rows.map(
        (row) => getComputedStyle(row.querySelector("[data-slot=slash-row-name]")!).fontSize,
      ),
    );
  expect(sizes).toEqual(["27px", "25px", "23px", "21px", "19px", "17px"]);
  // Beside the Headings row, at its right, and inside the window.
  const row = await option(page, "Headings").boundingBox();
  expect(sideBox && row && sideBox.x).toBeGreaterThanOrEqual((row?.x ?? 0) + (row?.width ?? 0));
  const width = page.viewportSize()?.width ?? 0;
  expect((sideBox?.x ?? 0) + (sideBox?.width ?? 0)).toBeLessThanOrEqual(width);
  await page.keyboard.press("ArrowLeft");
  await expect(six).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(six).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(six).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();

  // The "/" left plain after Escape goes, and a new one opens the menu again.
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/");
  await option(page, "Headings").click();
  await option(page, "Heading 2").click();
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type("Plans");
  await expect.poll(() => saved(page, file)).toBe(`${opened}\n## Plans\n`);
});

test(
  'near the window\'s bottom the menu opens above the "/", and the six stay in the window',
  layout,
  async ({ page, nido }) => {
    const lines = Array.from({ length: 40 }, (_, index) => `Line ${index + 1}.`);
    await openPage(page, nido, "slash-bottom", `${lines.join("\n\n")}\n`);
    await endOf(page, "Line 40.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/");
    await expect(menu(page)).toBeVisible();
    const height = page.viewportSize()?.height ?? 0;
    const slash = await page.locator(".nido-slash-typed").boundingBox();
    const box = await menu(page).boundingBox();
    if (!slash || !box) throw new Error("Not on screen");
    // No room under the "/" for the menu, so it opens above it, inside the window.
    expect(height - (slash.y + slash.height)).toBeLessThan(box.height);
    expect(box.y + box.height).toBeLessThanOrEqual(slash.y);
    expect(box.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowRight");
    const six = await menu(page).getByRole("group", { name: "Headings" }).boundingBox();
    expect(six && six.y >= 0 && six.y + six.height <= height).toBe(true);
  },
);

test('in a window with no room at the menu\'s right, the six open in place under "Headings"', async ({
  page,
  nido,
}) => {
  await page.setViewportSize({ width: 480, height: 800 });
  const { file, opened } = await emptyBlock(page, nido, "slash-headings-narrow");
  await page.keyboard.type("/");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const six = menu(page).getByRole("group", { name: "Headings" });
  await expect(six).toBeVisible();
  await expect(option(page, "Heading 1")).toHaveAttribute("aria-selected", "true");
  // Under "Headings", inside the menu and the window, and the rows after it move down.
  const sixBox = await six.boundingBox();
  const menuBox = await menu(page).boundingBox();
  const headings = await option(page, "Headings").boundingBox();
  const list = await option(page, "Bulleted list").boundingBox();
  if (!sixBox || !menuBox || !headings || !list) throw new Error("Not on screen");
  expect(sixBox.y).toBeGreaterThanOrEqual(headings.y + headings.height);
  expect(list.y).toBeGreaterThanOrEqual(sixBox.y + sixBox.height);
  expect(sixBox.x).toBeGreaterThanOrEqual(menuBox.x);
  expect(sixBox.x + sixBox.width).toBeLessThanOrEqual(menuBox.x + menuBox.width);
  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(480);
  await page.keyboard.press("ArrowLeft");
  await expect(six).toBeHidden();

  // A click opens them in place too, and a second click closes them.
  await option(page, "Headings").click();
  await expect(six).toBeVisible();
  await option(page, "Headings").click();
  await expect(six).toBeHidden();
  await option(page, "Headings").click();
  await option(page, "Heading 2").click();
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type("Plans");
  await expect.poll(() => saved(page, file)).toBe(`${opened}\n## Plans\n`);
});

test('typing filters: each matching heading directly, "h3" and "heading 5" find theirs', async ({
  page,
  nido,
}) => {
  const { file, opened } = await emptyBlock(page, nido, "slash-filter");
  await page.keyboard.type("/hea");
  expect(await rowNames(page)).toEqual([
    "Heading 1",
    "Heading 2",
    "Heading 3",
    "Heading 4",
    "Heading 5",
    "Heading 6",
  ]);
  expect(await tinted(page)).toEqual(["/hea"]);
  await page.keyboard.type("ding 5");
  expect(await rowNames(page)).toEqual(["Heading 5"]);
  await page.keyboard.press("Shift+Home");
  await page.keyboard.type("/li");
  expect(await rowNames(page)).toEqual(["Bulleted list", "Numbered list"]);
  await page.keyboard.press("Shift+Home");
  await page.keyboard.type("/xyz");
  await expect(menu(page)).toContainText("No matches.");
  await expect(menu(page).getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Shift+Home");
  await page.keyboard.type("/h3");
  expect(await rowNames(page)).toEqual(["Heading 3"]);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Lunch");
  await expect.poll(() => saved(page, file)).toBe(`${opened}\n### Lunch\n`);
});

test('"/" in the middle of text types a slash and opens nothing', async ({ page, nido }) => {
  const { file, opened } = await openPage(page, nido, "slash-text", PAGE);
  await endOf(page, "Saturday is for the old town.");
  await page.keyboard.type(" Bus/tram");
  await expect(menu(page)).toBeHidden();
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("old town.", "old town. Bus/tram"));
});

test("with an on-screen keyboard the menu lies full width above it, in two columns @layout", async ({
  page,
  nido,
}) => {
  await withKeyboard(page);
  const { file, opened } = await emptyBlock(page, nido, "slash-phone");
  await page.keyboard.type("/");
  await expect(menu(page)).toHaveAttribute("data-shape", "phone");
  const box = await menu(page).boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box?.x).toBe(0);
  expect(box?.width).toBe(width);
  expect(box?.height).toBeLessThanOrEqual(236);
  // Its bottom is the top of the bar above the keyboard, which stays.
  const inner = await page.evaluate(() => window.innerHeight);
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(inner - 300 - 44);
  await expect(page.getByRole("toolbar", { name: "Page editing" })).toBeVisible();
  // The Page is short, so it has room added at its end, and the "/" shows above the menu.
  await expect.poll(() => slashAboveMenu(page)).toBe(true);
  // Two columns, reading across, and no keys at the right end.
  const left = async (name: string) => (await option(page, name).boundingBox())?.x ?? -1;
  const top = async (name: string) => (await option(page, name).boundingBox())?.y ?? -1;
  expect(await top("Headings")).toBe(await top("Text"));
  expect(await left("Headings")).toBeGreaterThan(await left("Text"));
  expect(await left("Bulleted list")).toBe(await left("Text"));
  // Table and Callout, in a group of their own, start a line under the text blocks.
  expect(await left("Table")).toBe(await left("Text"));
  expect(await top("Table")).toBeGreaterThan(await top("Divider"));
  expect(await top("Callout")).toBe(await top("Table"));
  expect(await left("Callout")).toBe(await left("Divider"));
  await expect(option(page, "Text")).toHaveText("Text");
  const sizes = await menu(page)
    .getByRole("option")
    .evaluateAll((rows) => rows.map((row) => getComputedStyle(row).fontSize));
  expect(sizes).toEqual(Array(10).fill("16px"));

  // A tap on "Headings" opens the six in place, two to a line; a second tap closes them.
  const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  const press = (name: string) => (touch ? option(page, name).tap() : option(page, name).click());
  await press("Headings");
  const six = menu(page).getByRole("group", { name: "Headings" });
  await expect(six).toBeVisible();
  await expect.poll(() => slashAboveMenu(page)).toBe(true);
  expect(await top("Heading 2")).toBe(await top("Heading 1"));
  expect(await top("Heading 3")).toBeGreaterThan(await top("Heading 1"));
  expect(await left("Heading 3")).toBe(await left("Heading 1"));
  expect(await top("Bulleted list")).toBeGreaterThan(await top("Heading 1"));
  await press("Headings");
  await expect(six).toBeHidden();
  // The menu's room goes when it closes; the 44px toolbar and the 300px keyboard keep theirs.
  const content = page.locator(".nido-page-content [contenteditable=true]");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  expect(await content.evaluate((element) => element.style.paddingBottom)).toBe("344px");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/");
  await press("Headings");
  await press("Heading 3");
  await expect(menu(page)).toBeHidden();
  await page.keyboard.type("Lunch");
  await expect.poll(() => saved(page, file)).toBe(`${opened}\n### Lunch\n`);
});

test('the "+" beside a block adds one below or above it, and uses an empty one', async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "add-block", "Packing.\n\n- Boots\n- Map\n");
  const front = opened.slice(0, opened.indexOf("Packing."));
  const reads = (body: string) => expect.poll(() => saved(page, file)).toBe(`${front}${body}`);
  const lines = page.locator(".nido-page-content p");
  /** Moves the mouse onto `line`, then through the margin onto its "+", and clicks. */
  const add = async (line: Locator, modifiers: "Alt"[] = []) => {
    await line.hover({ position: { x: 5, y: 5 } });
    const plus = page.getByRole("button", { name: "Add block" });
    await expect
      .poll(async () => {
        const [shown, text] = [await plus.boundingBox(), await line.boundingBox()];
        return shown && text ? Math.abs(shown.y + 12 - text.y - text.height / 2) : Infinity;
      })
      .toBeLessThan(3);
    const box = (await plus.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await plus.click({ modifiers });
    await expect(menu(page)).toBeVisible();
  };
  const text = (words: string) => lines.filter({ hasText: words });

  // Without a pick, the empty line stays with the cursor in it, and isn't saved.
  await add(text("Packing."));
  expect(await tinted(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(lines).toHaveText(["Packing.", "", "Boots", "Map"]);
  expect(await saved(page, file)).toBe(opened);

  // The "+" of that line opens the menu on it, and a picked type takes what's typed next.
  await add(lines.nth(1));
  await expect(lines).toHaveCount(4);
  await menu(page).getByRole("option", { name: "Quote" }).click();
  await page.keyboard.type("Early.");
  await reads("Packing.\n\n> Early.\n\n- Boots\n- Map\n");

  await add(text("Packing."), ["Alt"]);
  await page.keyboard.type("Friday.");
  await expect(menu(page)).toHaveCount(0);
  await reads("Friday.\n\nPacking.\n\n> Early.\n\n- Boots\n- Map\n");

  // In a list it adds an item. The save of an item typed just before leaves the menu open.
  await add(text("Boots"));
  await page.keyboard.type("Rope");
  await add(text("Rope"));
  await reads("Friday.\n\nPacking.\n\n> Early.\n\n- Boots\n- Rope\n-\n- Map\n");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.type("Tent");
  await reads("Friday.\n\nPacking.\n\n> Early.\n\n- Boots\n- Rope\n- Tent\n- Map\n");

  // Enter at the end of the last block makes an empty one, which has its own "+".
  await text("Friday.").click();
  await add(text("Map"));
  await menu(page).getByRole("option", { name: "Text" }).click();
  await page.keyboard.type("Last.");
  await page.keyboard.press("Enter");
  await add(lines.last());
  await expect(lines.last()).toHaveText("");
  await page.keyboard.type("Keys.");
  await reads(
    "Friday.\n\nPacking.\n\n> Early.\n\n- Boots\n- Rope\n- Tent\n- Map\n\nLast.\n\nKeys.\n",
  );
});

test("an empty item added first in a list, and saved, leaves the text above it as text", async ({
  page,
  nido,
}) => {
  const text =
    "Packing.\n- Boots\n  - Left\n  - Right\n- Map\n\n> [!NOTE] Keys\n> Two sets.\n> 1. Ana\n";
  const { file, opened } = await openPage(page, nido, "add-block-first", text);
  const lines = page.locator(".nido-page-content p");
  const line = (words: string) => lines.filter({ hasText: words });
  const reads = async (body: string) => {
    await expect.poll(() => saved(page, file)).toBe(opened.replace(text, body));
    // The page takes the save's answer just after the file has changed.
    await page.waitForTimeout(1500);
    await expect(page.locator(".nido-page-content :is(h1, h2)")).toHaveCount(0);
  };
  /** Adds an item above `words` and types its text once the empty one is saved. */
  const addAbove = async (words: string, typed: string, empty: string, full: string) => {
    await line(words).hover({ position: { x: 5, y: 5 } });
    await page.getByRole("button", { name: "Add block" }).click({ modifiers: ["Alt"] });
    await reads(empty);
    await expect(menu(page)).toBeVisible();
    await page.keyboard.type(typed);
    await reads(full);
  };

  const nested = text.replace("  - Left", "\n  - Socks\n  - Left");
  await addAbove("Left", "Socks", text.replace("  - Left", "\n  -\n  - Left"), nested);
  const top = nested.replace("- Boots", "\n- Rope\n- Boots");
  await addAbove("Boots", "Rope", nested.replace("- Boots", "\n-\n- Boots"), top);
  const callout = top.replace("> 1. Ana", ">\n> 1. Kim\n> 2. Ana");
  await addAbove("Ana", "Kim", top.replace("> 1. Ana", ">\n> 1.\n> 2. Ana"), callout);
});

test("Enter at the start of a list's first item, once saved, leaves the text above it as text", async ({
  page,
  nido,
}) => {
  const text = "Packing.\n- Boots\n- Map\n";
  const { file, opened } = await openPage(page, nido, "enter-first-item", text);
  const lines = page.locator(".nido-page-content p");
  await startOf(page, "Boots");
  await page.keyboard.press("Enter");
  const reads = (body: string) =>
    expect.poll(() => saved(page, file)).toBe(opened.replace(text, body));
  await reads("Packing.\n\n-\n- Boots\n- Map\n");
  await page.waitForTimeout(1500);
  await expect(lines).toHaveText(["Packing.", "", "Boots", "Map"]);
  await page.keyboard.type("My ");
  await reads("Packing.\n\n-\n- My Boots\n- Map\n");
});

test('the "+" stays level with its item when a save redraws the page', async ({ page, nido }) => {
  const long = "Book the van early. The last weekend of the month fills up first. "
    .repeat(8)
    .trim();
  const text = `# Moving\n\n## Before the move\n\n${long}\n\n- Boots\n- Map\n`;
  const { file, opened } = await openPage(page, nido, "add-block-level", text);
  const item = page.locator(".nido-page-content p").filter({ hasText: "Boots" });
  const plus = page.getByRole("button", { name: "Add block" });
  await item.hover({ position: { x: 5, y: 5 } });
  await plus.click();
  await expect.poll(() => saved(page, file)).toBe(opened.replace("- Map", "-\n- Map"));
  // The page takes the save's answer just after the file has changed.
  await page.waitForTimeout(1500);
  const [shown, line] = [(await plus.boundingBox())!, (await item.boundingBox())!];
  expect(Math.abs(shown.y + shown.height / 2 - line.y - line.height / 2)).toBeLessThan(1);
});

test('the "+" keeps clear of the panel\'s edge, with the page centered', async ({ page, nido }) => {
  await openPage(page, nido, "add-block-margin", "# Moving\n\nPacking.\n");
  const line = page.locator(".nido-page-content p").filter({ hasText: "Packing." });
  const plus = page.getByRole("button", { name: "Add block" });
  /** The space left and right of the page's column, and left of its title and text. */
  const margins = () =>
    line.evaluate((element) => {
      const column = element.closest("article")!;
      const { paddingLeft, paddingRight } = getComputedStyle(column);
      const { left } = column.getBoundingClientRect();
      const title = column.querySelector("h1, textarea, [role=textbox]")!;
      return {
        left: parseFloat(paddingLeft),
        right: parseFloat(paddingRight),
        text: element.getBoundingClientRect().left - left,
        title: title.getBoundingClientRect().left - left,
      };
    });
  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await line.hover({ position: { x: 5, y: 5 } });
    await expect(plus).toBeVisible();
    const edge = await line.evaluate(
      (element) => element.closest("article")!.parentElement!.getBoundingClientRect().left,
    );
    await expect.poll(async () => (await plus.boundingBox())!.x - edge).toBeGreaterThanOrEqual(12);
    expect(await margins()).toEqual({ left: 56, right: 56, text: 56, title: 56 });
  }
  // A narrower window keeps its small margin, which only has room for the handle.
  await page.setViewportSize({ width: 767, height: 800 });
  await line.hover({ position: { x: 5, y: 5 } });
  await expect(plus).toHaveCount(0);
  expect(await margins()).toMatchObject({ left: 24, right: 24, text: 24 });
});

test("a page's title stays in place when its contents show", async ({ page, nido }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "syntax-tour");
  /** Where the title's words start. */
  const titleLeft = () =>
    editorTitle(page).evaluate((title) => {
      const range = document.createRange();
      range.selectNodeContents(title);
      return range.getBoundingClientRect().left;
    });
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  const onPage = await titleLeft();
  await pickMode(page, "Contents");
  await expect(page.getByText("Nothing inside")).toBeVisible();
  expect(await titleLeft()).toBe(onPage);
});
