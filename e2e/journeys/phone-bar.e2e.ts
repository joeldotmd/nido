import type { Locator, Page } from "@playwright/test";
import { editorSelection, endOf, openPage, saved } from "../support/page-typing.js";
import { expect, layout, test } from "../support/fixtures.js";

/**
 * The bar above a phone's on-screen keyboard, through the real API and Core, on files in the
 * worker's sample Home. Each journey uses a folder of its own, since journeys in a worker share
 * the Home.
 */

const LINE = "Saturday is for the old town.";
const PAGE = `${LINE}

## Sunday plans

- Book the tram tickets
`;
/** A Page longer than the screen, of short paragraphs. */
const LONG = `${Array.from({ length: 40 }, (_, index) => `Line ${index + 1} of the walk.`).join("\n\n")}\n`;
const KEYBOARD = 300;
const NAMES = [
  "Add block",
  "Block actions",
  "Bold",
  "Italic",
  "Underline",
  "Strikethrough",
  "Code",
  "Link",
  "Undo",
  "Redo",
];

const bar = (page: Page) => page.getByRole("toolbar", { name: "Page editing" });
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });
const menu = (page: Page) => page.getByRole("listbox", { name: "Block menu" });
const blockMenu = (page: Page) => page.getByRole("menu", { name: "Block actions" });
const types = (page: Page) => page.getByRole("menu", { name: "Turn into" });
const item = (page: Page, name: string) =>
  blockMenu(page).getByRole("menuitem", { name, exact: true });
const option = (page: Page, name: string) =>
  types(page).getByRole("menuitemradio", { name, exact: true });
const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");

/**
 * Makes the visible part of the window shorter by a keyboard's height while something takes
 * typing, as a phone's on-screen keyboard does; an emulated phone has no keyboard of its own.
 * Hide the simulated keyboard when the editor sets `inputmode="none"`.
 */
async function withKeyboard(page: Page) {
  await page.addInitScript((height) => {
    const viewport = Object.assign(new EventTarget(), { height: 0, scale: 1, offsetTop: 0 });
    const measure = () => {
      const typing =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.isContentEditable && document.activeElement.inputMode !== "none"
          : false;
      viewport.height = window.innerHeight - (typing ? height : 0);
      viewport.dispatchEvent(new Event("resize"));
    };
    measure();
    document.addEventListener("focusin", measure, true);
    document.addEventListener("focusout", () => setTimeout(measure), true);
    window.addEventListener("resize", measure);
    new MutationObserver(measure).observe(document, {
      attributes: true,
      attributeFilter: ["inputmode"],
      subtree: true,
    });
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  }, KEYBOARD);
}

/** A tap where the browser takes touch, else a click; at `position` in `target` if given. */
async function press(page: Page, target: Locator, position?: { x: number; y: number }) {
  const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  await (touch ? target.tap({ position }) : target.click({ position }));
}

/** Opens the Page with a keyboard, the cursor at the end of the block saying `words`. */
async function typing(
  page: Page,
  nido: Parameters<typeof openPage>[1],
  folder: string,
  words = LINE,
) {
  await withKeyboard(page);
  const { file } = await openPage(page, nido, folder, PAGE);
  await endOf(page, words);
  await expect(bar(page)).toBeVisible();
  return file;
}

const line = (page: Page, number: number) =>
  page.locator(".nido-page-content").getByText(`Line ${number} of the walk.`, { exact: true });

/** Where the cursor is drawn on screen, from the top of the window. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const selection = getSelection();
    const box = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
    return { top: box?.top ?? 0, bottom: box?.bottom ?? 0 };
  });

/** The top of the bar, from the top of the window. */
const barTop = async (page: Page) => (await bar(page).boundingBox())?.y ?? 0;

/** The icon drawn in `target`'s first icon, to compare two buttons' or rows' icons. */
const iconOf = (target: Locator) =>
  target
    .locator("svg")
    .first()
    .evaluate((icon) => icon.innerHTML);

test("editing bar stays above the keyboard with search open", layout, async ({ page, nido }) => {
  test.skip(page.viewportSize()!.width >= 640, "Only phones show the editing bar.");
  await typing(page, nido, "bar-search");
  const before = await bar(page).boundingBox();
  await page.getByRole("button", { name: "More actions" }).last().click();
  await page.getByRole("menuitem", { name: "Search", exact: true }).click();
  const search = page.getByRole("search");
  await search.getByRole("textbox", { name: "Search text" }).fill("town");
  await expect(search).toContainText("1/1");
  await press(page, editor(page).getByText(LINE));
  await expect(editor(page)).toBeFocused();
  await expect.poll(() => bar(page).boundingBox()).toEqual(before);
  await expect(search).toBeInViewport();
});

test(
  "shows five toolbar groups above the keyboard and hides them when the keyboard closes",
  layout,
  async ({ page, nido }) => {
    await typing(page, nido, "bar-show");
    const box = await bar(page).boundingBox();
    const inner = await page.evaluate(() => ({ height: window.innerHeight, width: innerWidth }));
    expect(box?.x).toBe(0);
    expect(box?.width).toBe(inner.width);
    expect(box?.height).toBe(44);
    expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(inner.height - KEYBOARD);
    expect(
      await bar(page)
        .getByRole("button")
        .evaluateAll((all) => all.map((each) => each.getAttribute("aria-label"))),
    ).toEqual(NAMES);
    // Dividers after "+", after the block type, after Code, and after "Link".
    const order = await bar(page).evaluate((element) =>
      [...element.querySelectorAll("button, [role=separator]")].map((each) =>
        each.getAttribute("role") === "separator" ? "|" : each.getAttribute("aria-label"),
      ),
    );
    expect(order).toEqual([
      "Add block",
      "|",
      "Block actions",
      "|",
      "Bold",
      "Italic",
      "Underline",
      "Strikethrough",
      "Code",
      "|",
      "Link",
      "|",
      "Undo",
      "Redo",
    ]);
    // Nothing to undo or redo yet.
    await expect(button(page, "Undo")).toBeDisabled();
    await expect(button(page, "Redo")).toBeDisabled();
    // The keyboard closes as the Page lets go of the focus, and the bar goes with it.
    await editor(page).evaluate((element) => element.blur());
    await expect(bar(page)).toBeHidden();
  },
);

test(
  "each style button switches its style, with the gray circle, and the focus stays",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-styles");
    // On text the cursor is about to type: the style waits, and what's typed has it.
    await page.keyboard.type(" ");
    await press(page, button(page, "Bold"));
    await expect(button(page, "Bold")).toHaveAttribute("aria-pressed", "true");
    await expect(button(page, "Bold")).toHaveAttribute("data-on", "true");
    await page.keyboard.type("Go");
    await expect.poll(() => saved(page, file)).toContain(`${LINE} **Go**`);
    await expect(editor(page)).toBeFocused();
    // On selected words.
    for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowLeft");
    const styles: [string, string][] = [
      ["Italic", "***Go***"],
      ["Underline", "<u>***Go***</u>"],
      ["Strikethrough", "<u>***~~Go~~***</u>"],
    ];
    for (const [name, written] of styles) {
      await press(page, button(page, name));
      await expect(button(page, name)).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => saved(page, file)).toContain(`${LINE} ${written}`);
    }
    const circle = await button(page, "Italic").evaluate(
      (each) => getComputedStyle(each).backgroundColor,
    );
    const plain = await button(page, "Code").evaluate(
      (each) => getComputedStyle(each).backgroundColor,
    );
    expect(circle).not.toBe(plain);
    await expect(editor(page)).toBeFocused();
  },
);

test(
  "Undo and Redo undo and redo, and are dimmed with nothing to do",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-undo");
    await page.keyboard.type(" Bus");
    await expect(button(page, "Undo")).toBeEnabled();
    await press(page, button(page, "Undo"));
    await expect.poll(() => saved(page, file)).not.toContain("Bus");
    await expect(button(page, "Redo")).toBeEnabled();
    await press(page, button(page, "Redo"));
    await expect.poll(() => saved(page, file)).toContain(`${LINE} Bus`);
    await expect(button(page, "Redo")).toBeDisabled();
    await expect(editor(page)).toBeFocused();
  },
);

test('"Link" opens the Link box in the bar\'s place', layout, async ({ page, nido }) => {
  await typing(page, nido, "bar-link");
  for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowLeft");
  await press(page, button(page, "Link"));
  await expect(page.locator("[data-slot=popover]")).toBeVisible();
  await expect(bar(page)).toBeHidden();
});

/** Opens "Turn into" in the menu of the block with the cursor. */
async function openTypes(page: Page) {
  await press(page, button(page, "Block actions"));
  await press(page, blockMenu(page).getByRole("menuitem", { name: /^Turn into/ }));
  await expect(types(page)).toBeVisible();
}

test(
  "opens the current block's actions above the toolbar and saves the changes",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-menu");
    await press(page, button(page, "Block actions"));
    await expect(blockMenu(page)).toBeVisible();
    await expect(button(page, "Block actions")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".nido-page-content .nido-picked-block")).toHaveText(LINE);
    // Above the bar, and the bar stays.
    const list = await blockMenu(page).boundingBox();
    const under = await bar(page).boundingBox();
    expect(Math.round((list?.y ?? 0) + (list?.height ?? 0))).toBe(Math.round(under?.y ?? -1));
    // A second tap closes it.
    await press(page, button(page, "Block actions"));
    await expect(blockMenu(page)).toBeHidden();
    await expect(page.locator(".nido-picked-block")).toHaveCount(0);

    await press(page, button(page, "Block actions"));
    await press(page, item(page, "Move down"));
    await expect(blockMenu(page)).toBeHidden();
    await expect(editor(page)).toBeFocused();
    await expect.poll(() => saved(page, file)).toContain(`## Sunday plans\n\n${LINE}\n`);
    await press(page, button(page, "Block actions"));
    await press(page, item(page, "Duplicate"));
    await expect.poll(() => saved(page, file)).toContain(`${LINE}\n\n${LINE}\n`);
    await press(page, button(page, "Block actions"));
    await press(page, item(page, "Delete"));
    await expect.poll(() => saved(page, file)).not.toContain(`${LINE}\n\n${LINE}\n`);
    // Typing closes the menu.
    await press(page, button(page, "Block actions"));
    await expect(blockMenu(page)).toBeVisible();
    await page.keyboard.type("x");
    await expect(blockMenu(page)).toBeHidden();
  },
);

test(
  "a callout turns into another type from its text, by way of Callout",
  layout,
  async ({ page, nido }) => {
    await withKeyboard(page);
    const { file } = await openPage(page, nido, "bar-callout-types", "> [!TIP] Bags\n> Pack.\n");
    await press(page, page.locator(".nido-page-content").getByText("Pack."));
    await press(page, button(page, "Block actions"));
    await press(page, blockMenu(page).getByRole("menuitem", { name: "Callout", exact: true }));
    await press(page, blockMenu(page).getByRole("menuitem", { name: "Turn into, Callout" }));
    await press(page, types(page).getByRole("menuitemradio", { name: "To-do" }));
    await expect.poll(() => saved(page, file)).toContain("- [ ] Bags\n\n  Pack.\n");
    await expect(editor(page)).toBeFocused();
  },
);

test("a divider selected with a tap has the bar and its menu", layout, async ({ page, nido }) => {
  await withKeyboard(page);
  const { file } = await openPage(page, nido, "bar-divider", "Above.\n\n---\n\nBelow.\n");
  await press(page, page.locator(".nido-page-content hr"));
  await expect(button(page, "Block actions")).toBeVisible();
  await expect(button(page, "Bold")).toBeDisabled();
  await press(page, button(page, "Block actions"));
  await expect(blockMenu(page).getByRole("menuitem", { name: /^Turn into/ })).toHaveCount(0);
  await press(page, item(page, "Move up"));
  await expect.poll(() => saved(page, file)).toContain("---\n\nAbove.\n\nBelow.\n");
});

test(
  "toasts stay above the toolbar and menu when a divider is selected",
  layout,
  async ({ page, nido }) => {
    await openPage(page, nido, "bar-divider-toast", "Above.\n\n---\n\nBelow.\n");
    const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
    test.skip(!touch, "Only touch screens show the bar without a keyboard.");
    // Simulate a failed save so the toast stays open while the menu opens.
    await page.route("**/items/document/edits", (route) => route.fulfill({ status: 500 }));
    await endOf(page, "Above.");
    await page.keyboard.type(" More.");
    const toast = page.locator("[data-slot=toast]", { hasText: "couldn’t be saved" });
    await expect(toast).toBeVisible({ timeout: 15_000 });
    await press(page, page.locator(".nido-page-content hr"));
    await expect(bar(page)).toBeVisible();
    const above = async (target: Locator) => {
      const box = await toast.boundingBox();
      const under = await target.boundingBox();
      return box !== null && under !== null && box.y + box.height <= under.y;
    };
    await expect.poll(() => above(bar(page))).toBe(true);
    await press(page, button(page, "Block actions"));
    await expect(blockMenu(page)).toBeVisible();
    await expect.poll(() => above(blockMenu(page))).toBe(true);
    await press(page, item(page, "Delete"));
    await expect(page.locator(".nido-page-content hr")).toHaveCount(0);
  },
);

test(
  "Escape closes the menu and typing resumes at the same spot",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-escape");
    await press(page, button(page, "Block actions"));
    await expect(blockMenu(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(blockMenu(page)).toHaveCount(0);
    await page.keyboard.type(" Bring water.");
    await expect.poll(() => saved(page, file)).toContain(`${LINE} Bring water.`);
  },
);

test(
  "the last line stays visible above the menu with reduced motion on",
  layout,
  async ({ page, nido }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await withKeyboard(page);
    await openPage(page, nido, "bar-reduced-motion", LONG);
    await endOf(page, "Line 40 of the walk.");
    await press(page, button(page, "Block actions"));
    await expect(blockMenu(page)).toBeVisible();
    await expect
      .poll(async () => {
        const text = (await line(page, 40).boundingBox())!;
        const list = (await blockMenu(page).boundingBox())!;
        return text.y + text.height <= list.y;
      })
      .toBe(true);
  },
);

test(
  "keeps the tapped line above the phone toolbar when the browser is busy",
  layout,
  async ({ page, nido }) => {
    await withKeyboard(page);
    await openPage(page, nido, "bar-slow-tap", LONG);
    const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
    test.skip(!touch, "This test needs a touch screen to move the cursor after the tap.");
    // Keep the browser busy for 80ms so the cursor moves after the editor stops tracking the tap.
    await page.evaluate(() =>
      window.addEventListener(
        "mousedown",
        () => {
          const end = performance.now() + 80;
          while (performance.now() < end);
        },
        true,
      ),
    );
    expect((await line(page, 13).boundingBox())!.y).toBeGreaterThan(844 - KEYBOARD);
    await press(page, line(page, 13));
    await expect(bar(page)).toBeVisible();
    await expect
      .poll(async () => {
        const box = (await line(page, 13).boundingBox())!;
        return box.y + box.height <= (await barTop(page));
      })
      .toBe(true);
  },
);

test("a tap a little above or below a divider selects it", layout, async ({ page, nido }) => {
  await openPage(page, nido, "bar-divider-near", "Above.\n\n---\n\nBelow.\n");
  const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  test.skip(!touch, "Only touch screens have the taller area.");
  const divider = page.locator(".nido-page-content hr");
  const selected = page.locator(".nido-page-content hr.ProseMirror-selectednode");
  for (const [text, away] of [
    ["Above.", 12],
    ["Below.", -12],
  ] as const) {
    // A tap on the text itself still puts the cursor there.
    await endOf(page, text);
    await expect(selected).toHaveCount(0);
    const box = (await divider.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + away);
    await expect(selected).toHaveCount(1);
  }
});

test(
  '"Turn into" marks the block\'s type and changes it in place',
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-types", "Book the tram tickets");
    await openTypes(page);
    await expect(option(page, "Bulleted list")).toBeChecked();
    expect(await iconOf(button(page, "Block actions"))).toBe(
      await iconOf(option(page, "Bulleted list")),
    );
    await press(page, option(page, "To-do"));
    await expect(types(page)).toBeHidden();
    await expect.poll(() => saved(page, file)).toContain("- [ ] Book the tram tickets");
    await expect(editor(page)).toBeFocused();
  },
);

test(
  "Callout, last in Turn into for a paragraph, makes it a note with its text, saved in the file",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-callout");
    await turnIntoCallout(page);
    await expect(page.locator(".nido-page-content aside.nido-callout")).toContainText(LINE);
    await expect.poll(() => saved(page, file)).toContain(`> [!NOTE]\n> ${LINE}\n`);
    // The cursor stays at the end of the text.
    await expect
      .poll(() => editorSelection(page))
      .toEqual({
        from: { text: LINE, offset: LINE.length },
        to: { text: LINE, offset: LINE.length },
      });
  },
);

/** Picks "Callout", last in "Turn into", and waits for the note. */
async function turnIntoCallout(page: Page) {
  await openTypes(page);
  await expect(types(page).getByRole("menuitemradio").last()).toHaveAccessibleName("Callout");
  await option(page, "Callout").scrollIntoViewIfNeeded();
  await press(page, option(page, "Callout"));
  await expect(types(page)).toBeHidden();
  await expect(page.locator(".nido-page-content .nido-callout-kind")).toHaveText("Note");
}

test(
  "Callout in a heading makes a note with the heading's words as its title, saved in the file",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-heading-callout", "Sunday plans");
    await turnIntoCallout(page);
    await expect
      .poll(() => saved(page, file))
      .toContain(`---\n${LINE}\n\n> [!NOTE] Sunday plans\n\n- Book the tram tickets\n`);
    await expect
      .poll(() => editorSelection(page))
      .toEqual({
        from: { text: "Sunday plans", offset: 12 },
        to: { text: "Sunday plans", offset: 12 },
      });
  },
);

test(
  "Callout in a list item moves the whole list into a note, still a list, saved in the file",
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-list-callout", "Book the tram tickets");
    await turnIntoCallout(page);
    await expect
      .poll(() => saved(page, file))
      .toContain(`---\n${LINE}\n\n## Sunday plans\n\n> [!NOTE]\n> - Book the tram tickets\n`);
  },
);

test(
  'in a heading, "Turn into" has "Headings" closed until it\'s tapped',
  layout,
  async ({ page, nido }) => {
    const file = await typing(page, nido, "bar-heading", "Sunday plans");
    await openTypes(page);
    const headings = types(page).getByRole("menuitem", { name: "Headings" });
    await expect(headings).toHaveAttribute("aria-expanded", "false");
    await press(page, headings);
    await expect(option(page, "Heading 2")).toBeChecked();
    expect(await iconOf(button(page, "Block actions"))).toBe(
      await iconOf(option(page, "Heading 2")),
    );
    await press(page, option(page, "Text"));
    await expect.poll(() => saved(page, file)).toMatch(/\nSunday plans\n/);
  },
);

test('the "/" menu opens above the bar', layout, async ({ page, nido }) => {
  await typing(page, nido, "bar-slash");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(menu(page)).toBeVisible();
  await expect(bar(page)).toBeVisible();
  const list = await menu(page).boundingBox();
  const under = await bar(page).boundingBox();
  expect(Math.round((list?.y ?? 0) + (list?.height ?? 0))).toBe(Math.round(under?.y ?? -1));
});

/** The part of the bar that scrolls: all but "+". */
const scroller = (page: Page) => bar(page).locator("[data-slot=phone-bar-scroller]");
/** Where the screen's edge falls on the bar: through a button, beside one, or nowhere. */
const edge = (page: Page) =>
  scroller(page).evaluate((element) => {
    const right = element.getBoundingClientRect().right;
    const buttons = [...element.querySelectorAll("button")].map((each) =>
      each.getBoundingClientRect(),
    );
    return {
      scrolls: element.scrollWidth > element.clientWidth,
      cut: buttons.some((box) => box.left < right && box.right > right),
      fade: getComputedStyle(element).maskImage,
    };
  });

test(
  'on a narrow phone all but "+" scrolls, with a button cut at the edge and no fade',
  layout,
  async ({ page, nido }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await typing(page, nido, "bar-narrow");
    expect(await edge(page)).toEqual({ scrolls: true, cut: true, fade: "none" });
    // "Undo" is the button cut.
    const undo = await button(page, "Undo").boundingBox();
    expect(undo?.x).toBeLessThan(390);
    expect((undo?.x ?? 0) + (undo?.width ?? 0)).toBeGreaterThan(390);
    // At any width the bar scrolls at, a button is cut.
    for (const width of [320, 340, 360, 375, 412, 430]) {
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(() => edge(page)).toEqual({ scrolls: true, cut: true, fade: "none" });
    }
    // A swipe brings the rest in, and "+" stays.
    const plus = await button(page, "Add block").boundingBox();
    // Swipe again if the first came before the buttons spread out to the new width.
    await expect(async () => {
      await scroller(page).evaluate((element) => element.scrollBy({ left: 200 }));
      await expect(button(page, "Redo")).toBeInViewport({ ratio: 1, timeout: 500 });
    }).toPass({ timeout: 10_000 });
    expect(await button(page, "Add block").boundingBox()).toEqual(plus);
    // Where every button fits, nothing scrolls and nothing is cut.
    await page.setViewportSize({ width: 440, height: 700 });
    await expect.poll(() => edge(page)).toEqual({ scrolls: false, cut: false, fade: "none" });
    await expect(bar(page).getByRole("button")).toHaveCount(10);
  },
);

test("adds a heading below the current block from the + menu", layout, async ({ page, nido }) => {
  const file = await typing(page, nido, "bar-plus");
  // The block's menu closes as the panel opens, and the panel as the block's menu opens.
  await press(page, button(page, "Block actions"));
  await expect(blockMenu(page)).toBeVisible();
  await press(page, button(page, "Add block"));
  await expect(blockMenu(page)).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await press(page, button(page, "Block actions"));
  await expect(menu(page)).toBeHidden();
  await expect(blockMenu(page)).toBeVisible();

  await press(page, button(page, "Add block"));
  await press(page, menu(page).getByRole("option", { name: "Headings", exact: true }));
  await press(page, menu(page).getByRole("option", { name: "Heading 3", exact: true }));
  await expect(menu(page)).toBeHidden();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("Bags");
  await expect.poll(() => saved(page, file)).toContain(`${LINE}\n\n### Bags\n\n## Sunday plans`);
});

test(
  "adds a block below the entire table when + is tapped in a cell",
  layout,
  async ({ page, nido }) => {
    await withKeyboard(page);
    const table = "| Item | Price |\n| ---- | ----- |\n| Tent | 189   |";
    const { file } = await openPage(page, nido, "bar-plus-table", `${table}\n\nAfter.\n`);
    await endOf(page, "Tent");
    await press(page, button(page, "Add block"));
    await press(page, menu(page).getByRole("option", { name: "Quote", exact: true }));
    await expect(menu(page)).toBeHidden();
    await page.keyboard.type("Rent it");
    await expect.poll(() => saved(page, file)).toMatch(/189 +\|\n\n> Rent it\n\nAfter\./);
  },
);

test(
  "adds blocks from a list in a callout or a quote without changing the list",
  layout,
  async ({ page, nido }) => {
    await withKeyboard(page);
    const inside = (name: string) => `> - ${name} tent\n>   - ${name} pegs\n> - ${name} stove`;
    const text = `> [!tip] Packing\n${inside("Red")}\n\nBetween.\n\n${inside("Blue")}\n\nAfter.\n`;
    const { file } = await openPage(page, nido, "bar-plus-list", text);
    const pick = async (at: string, row: string, typed: string) => {
      await endOf(page, at);
      await press(page, button(page, "Add block"));
      await press(page, menu(page).getByRole("option", { name: row, exact: true }));
      await expect(menu(page)).toBeHidden();
      await page.keyboard.type(typed);
    };
    await pick("Red pegs", "Code block", "ls");
    await expect
      .poll(() => saved(page, file))
      .toContain(`Packing\n${inside("Red")}\n>\n> \`\`\`\n> ls\n> \`\`\`\n\nBetween.`);
    await pick("Red pegs", "To-do", "Poles");
    await expect
      .poll(() => saved(page, file))
      .toContain("> - Red tent\n>   - Red pegs\n>   - [ ] Poles\n> - Red stove\n");
    await pick("Blue pegs", "Numbered list", "First");
    await expect
      .poll(() => saved(page, file))
      .toContain(`Between.\n\n${inside("Blue")}\n>\n> 1. First\n\nAfter.`);
  },
);

test(
  "opens the block menu above the toolbar and adds an empty block below the selected divider",
  layout,
  async ({ page, nido }) => {
    const { file } = await openPage(page, nido, "bar-plus-divider", "Above.\n\n---\n\nBelow.\n");
    const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
    test.skip(!touch, "Only touch screens show the bar without a keyboard.");
    await press(page, page.locator(".nido-page-content hr"));
    await press(page, button(page, "Add block"));
    await expect(menu(page)).toBeVisible();
    await press(page, menu(page).getByRole("option", { name: "To-do", exact: true }));
    await expect(menu(page)).toBeHidden();
    // One Undo removes the block and the empty line added for it.
    const blocks = editor(page).locator("> *");
    await expect(blocks).toHaveCount(4);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(blocks).toHaveCount(3);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(blocks).toHaveCount(4);
    await page.keyboard.type("Bags");
    await expect.poll(() => saved(page, file)).toContain("---\n\n- [ ] Bags\n\nBelow.\n");
  },
);

test("new lines typed near the bottom stay above the bar", layout, async ({ page, nido }) => {
  await withKeyboard(page);
  await openPage(page, nido, "bar-type-low", LONG);
  await endOf(page, "Line 30 of the walk.");
  await expect(bar(page)).toBeVisible();
  // The line ends 30px above the bar, so the second new line would go under it.
  const above = (await barTop(page)) - 30;
  await line(page, 30).evaluate((element, bottom) => {
    let scroller = element.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    scroller?.scrollBy({ top: element.getBoundingClientRect().bottom - bottom });
  }, above);
  expect(Math.abs((await caret(page)).bottom - above)).toBeLessThan(10);
  for (let index = 1; index <= 5; index++) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(`New ${index}`);
    // Right after the keys, before anything else draws the bar again.
    const now = await page.evaluate(
      () =>
        new Promise<{ top: number; bottom: number }>((resolve) =>
          requestAnimationFrame(() => {
            const selection = getSelection();
            const box = selection?.rangeCount
              ? selection.getRangeAt(0).getBoundingClientRect()
              : null;
            resolve({ top: box?.top ?? 0, bottom: box?.bottom ?? 0 });
          }),
        ),
    );
    expect(now.bottom, `line ${index}`).toBeLessThanOrEqual(await barTop(page));
    expect(now.top, `line ${index}`).toBeGreaterThan(0);
  }
});

test(
  "a tap that brings the keyboard up leaves the Page where it was tapped",
  layout,
  async ({ page, nido }) => {
    await withKeyboard(page);
    await openPage(page, nido, "bar-tap", LONG);
    await endOf(page, "Line 38 of the walk.");
    await editor(page).evaluate((element) => element.blur());
    await expect(bar(page)).toBeHidden();
    await line(page, 1).evaluate((element) => element.scrollIntoView({ block: "start" }));
    // The keyboard opens as the Page takes the focus, before the editor has the tapped place.
    await press(page, line(page, 5));
    await expect(bar(page)).toBeVisible();
    await expect
      .poll(() => editorSelection(page))
      .toMatchObject({ from: { text: "Line 5 of the walk." } });
    const box = await line(page, 5).boundingBox();
    expect(box?.y).toBeGreaterThan(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(await barTop(page));
  },
);

test(
  "a tap where the cursor already is brings it above the bar as the keyboard opens",
  layout,
  async ({ page, nido }) => {
    await withKeyboard(page);
    await openPage(page, nido, "bar-tap-same", LONG);
    await endOf(page, "Line 30 of the walk.");
    const top = await barTop(page);
    await editor(page).evaluate((element) => element.blur());
    await expect(bar(page)).toBeHidden();
    // The line ends 20px below the bar's top: under the bar once the keyboard is up.
    await line(page, 30).evaluate((element, bottom) => {
      let scroller = element.parentElement;
      while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
        scroller = scroller.parentElement;
      }
      scroller?.scrollBy({ top: element.getBoundingClientRect().bottom - bottom });
    }, top + 20);
    // A tap past the line's end, where the cursor already is.
    const box = await line(page, 30).boundingBox();
    await press(page, page.locator("body"), {
      x: (box?.x ?? 0) + (box?.width ?? 0) - 2,
      y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
    });
    await expect(bar(page)).toBeVisible();
    await expect
      .poll(() => editorSelection(page))
      .toMatchObject({ from: { text: "Line 30 of the walk.", offset: 20 } });
    await expect.poll(async () => (await caret(page)).bottom).toBeLessThanOrEqual(top);
  },
);

test("moves a block to a new page from the phone toolbar", layout, async ({ page, nido }) => {
  const file = await typing(page, nido, "bar-move-to");
  await press(page, button(page, "Block actions"));
  await press(page, item(page, "Move to…"));
  const window = page.getByRole("dialog", { name: "Move to", exact: true });
  await expect(window).toBeVisible();
  await expect(blockMenu(page)).toBeHidden();
  if ((page.viewportSize()?.width ?? 0) < 640) {
    await expect
      .poll(() => window.boundingBox())
      .toMatchObject({ x: 0, y: 0, width: page.viewportSize()?.width });
  }
  await press(page, window.getByRole("button", { name: "bar-move-to", exact: true }));
  await expect(window.getByText(`titled “${LINE}” in “bar-move-to”.`)).toBeVisible();
  await press(page, window.getByRole("button", { name: "Move", exact: true }));
  await expect(page.getByRole("dialog", { name: "Moved to “bar-move-to”" })).toBeVisible();
  expect(await saved(page, file)).not.toContain(LINE);
  await expect(editor(page).getByText(LINE)).toHaveCount(0);
});
