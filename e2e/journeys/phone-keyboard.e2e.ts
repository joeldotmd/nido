import { mkdir, writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { endOf, openPage, saved } from "../support/page-typing.js";
import { closeSidebarOverlay, openInExplorer, settled } from "../support/workspace.js";
import { chatsTest, expect, layout, test } from "../support/fixtures.js";

/**
 * The simulated phone has no keyboard. Test both browser behaviors by shrinking the whole page
 * (`page`) or just the visual viewport (`visible`).
 */
const KINDS = ["page", "visible"] as const;
const SIZE = { width: 390, height: 844 };
/** Height in CSS pixels available above the keyboard. */
const LEFT = 448;
/** Edge shrinks the page but reports a visible height that is shorter still, by this much. */
const UNREPORTED = 58;

async function phoneKeyboard(page: Page, kind: (typeof KINDS)[number] | "short") {
  if (kind !== "page") {
    await page.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), {
        height: window.innerHeight,
        scale: 1,
        offsetTop: 0,
      });
      Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    });
  }
  const leave = async (height: number) => {
    if (kind !== "visible") await page.setViewportSize({ ...SIZE, height });
    if (kind !== "page") {
      const unreported = kind === "short" && height === LEFT ? UNREPORTED : 0;
      await page.evaluate((visible) => {
        const viewport = Object.assign(window.visualViewport!, { height: visible });
        viewport.dispatchEvent(new Event("resize"));
      }, height - unreported);
    }
  };
  return { open: () => leave(LEFT), close: () => leave(SIZE.height) };
}

const bottomOf = async (target: Locator) => {
  const box = await target.boundingBox();
  return box ? Math.round(box.y + box.height) : null;
};
/** Wait until the bottom of `target` meets the top of the keyboard. */
const onKeyboard = (target: Locator) => expect.poll(() => bottomOf(target)).toBe(LEFT);
/** Wait until the entire element is visible above the keyboard. */
const aboveKeyboard = (target: Locator) =>
  expect
    .poll(async () => {
      const box = await target.boundingBox();
      return box !== null && box.y >= 0 && box.y + box.height <= LEFT;
    })
    .toBe(true);
/** Check that the page background matches `target` so any strip above the keyboard blends in. */
const matchesBelow = (target: Locator) =>
  expect
    .poll(() =>
      target.evaluate((element) => {
        const color = (of: Element) => getComputedStyle(of).backgroundColor;
        return color(document.documentElement) === color(element);
      }),
    )
    .toBe(true);
const pageBackground = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);

const onlyPhones = (page: Page) =>
  test.skip(page.viewportSize()!.width >= 640, "This test uses a phone-sized viewport.");

for (const [kind, where] of [
  ["page", "the browser resizes the page"],
  ["visible", "the keyboard covers the page"],
  ["short", "the browser reports too little visible height"],
] as const) {
  test(
    `the block, page, and table menus meet the formatting bar when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const table = "| Item | Price |\n| ---- | ----- |\n| Tent | 189 |";
      await openPage(page, nido, `keyboard-menus-${kind}`, `${table}\n\nPack the tent.\n`);
      await endOf(page, "Pack the tent.");
      await keyboard.open();
      const bar = page.getByRole("toolbar", { name: "Page editing" });
      await onKeyboard(bar);
      const meetsBar = async (menu: Locator) => {
        await expect(menu).toBeVisible();
        await expect
          .poll(async () => (await bottomOf(menu))! - Math.round((await bar.boundingBox())!.y))
          .toBe(0);
      };

      await page.keyboard.press("Enter");
      await page.keyboard.type("/");
      await meetsBar(page.getByRole("listbox", { name: "Block menu" }));
      await page.keyboard.press("Escape");
      await page.keyboard.press("Backspace");
      await page.keyboard.type("@se");
      await meetsBar(page.getByRole("listbox", { name: "Pages" }));
      await page.keyboard.press("Escape");

      await endOf(page, "189");
      await bar.getByRole("button", { name: "Table", exact: true }).tap();
      await meetsBar(page.getByRole("menu", { name: "Table actions" }));
    },
  );
}

for (const kind of KINDS) {
  const where = kind === "page" ? "the browser resizes the page" : "the keyboard covers the page";

  test(
    `the formatting bar and Link box meet the top of the keyboard when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const line = "Saturday is for the old town.";
      const lines = (from: number) =>
        Array.from({ length: 20 }, (_, at) => `Line ${from + at}.`).join("\n\n");
      const text = `${lines(1)}\n\n${line}\n\n${lines(21)}\n`;
      await openPage(page, nido, `keyboard-${kind}`, text);
      await endOf(page, line);
      const background = await pageBackground(page);
      await keyboard.open();
      const bar = page.getByRole("toolbar", { name: "Page editing" });
      await onKeyboard(bar);
      await matchesBelow(bar);
      // The cursor's line stays above the bar.
      const typed = page.locator(".nido-page-content").getByText(line, { exact: true });
      await expect.poll(() => bottomOf(typed)).toBeLessThanOrEqual(LEFT - 44);

      await bar.getByRole("button", { name: "Link", exact: true }).tap();
      const box = page.locator("[data-slot=popover]");
      await expect(box.getByRole("textbox", { name: "Link" })).toBeFocused();
      await onKeyboard(box);
      await matchesBelow(box);
      await page.keyboard.press("Escape");
      await page.locator(".nido-page-content [contenteditable=true]").evaluate((at) => at.blur());
      await keyboard.close();
      await expect(bar).toBeHidden();
      expect(await pageBackground(page)).toBe(background);
    },
  );

  test(
    `replacing the keyboard with the block menu keeps the page still when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const line = "Saturday is for the old town.";
      const lines = (from: number) =>
        Array.from({ length: 20 }, (_, at) => `Line ${from + at}.`).join("\n\n");
      const text = `${lines(1)}\n\n${line}\n\n${lines(21)}\n`;
      const { file } = await openPage(page, nido, `keyboard-plus-${kind}`, text);
      const before = await saved(page, file);
      await endOf(page, line);
      await keyboard.open();
      const bar = page.getByRole("toolbar", { name: "Page editing" });
      await onKeyboard(bar);
      const panel = page.getByRole("listbox", { name: "Block menu" });
      const editor = page.locator(".nido-page-content [contenteditable=true]");
      // By its first words: Backspace deletes a letter further on.
      const typed = page.locator(".nido-page-content").getByText("Saturday is");
      await expect.poll(() => bottomOf(typed)).toBeLessThanOrEqual(LEFT - 44);
      const at = await bottomOf(typed);

      /** Tap "+": the page asks for no keyboard, and the panel takes its place. */
      const open = async () => {
        await bar.getByRole("button", { name: "Add block", exact: true }).tap();
        await expect(editor).toHaveAttribute("inputmode", "none");
        await keyboard.close();
        await expect(panel).toBeVisible();
        await onKeyboard(bar);
        await expect.poll(async () => (await panel.boundingBox())?.y).toBe(LEFT);
        await expect(editor).toBeFocused();
        expect(await bottomOf(typed)).toBe(at);
      };
      /** The page asks for the keyboard again, and it takes the panel's place. */
      const back = async () => {
        await expect(editor).not.toHaveAttribute("inputmode");
        await keyboard.open();
        await expect(panel).toBeHidden();
        await onKeyboard(bar);
        await expect(editor).toBeFocused();
        await expect.poll(() => bottomOf(typed)).toBe(at);
      };

      await open();
      await bar.getByRole("button", { name: "Close block menu", exact: true }).tap();
      await back();
      await open();
      await typed.tap();
      await back();
      expect(await saved(page, file)).toBe(before);
      await open();
      await page.keyboard.press("Backspace");
      await back();
    },
  );

  test(
    `choosing a block inserts it below the current block or replaces an empty one when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const { file } = await openPage(page, nido, `keyboard-pick-${kind}`, "Take the tram.\n");
      await endOf(page, "Take the tram.");
      await keyboard.open();
      const bar = page.getByRole("toolbar", { name: "Page editing" });
      const panel = page.getByRole("listbox", { name: "Block menu" });
      const editor = page.locator(".nido-page-content [contenteditable=true]");
      const pick = async (name: string) => {
        await bar.getByRole("button", { name: "Add block", exact: true }).tap();
        await keyboard.close();
        await panel.getByRole("option", { name, exact: true }).tap();
        await expect(editor).not.toHaveAttribute("inputmode");
        await keyboard.open();
        await expect(panel).toBeHidden();
        await onKeyboard(bar);
      };

      // One Undo takes the new block off.
      await pick("Callout");
      await expect(editor.locator(".nido-callout")).toHaveCount(1);
      await bar.getByRole("button", { name: "Undo", exact: true }).tap();
      await expect(editor.locator(".nido-callout")).toHaveCount(0);
      await expect(editor.locator("p")).toHaveCount(1);

      await pick("Quote");
      await page.keyboard.type("Line 2");
      await expect.poll(() => saved(page, file)).toContain("Take the tram.\n\n> Line 2\n");
      await endOf(page, "Take the tram.");
      await page.keyboard.press("Enter");
      await pick("To-do");
      await page.keyboard.type("Bags");
      await expect
        .poll(() => saved(page, file))
        .toContain("Take the tram.\n\n- [ ] Bags\n\n> Line 2\n");
    },
  );

  test(
    `the last line stays above the toolbar as the block menu opens and closes when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const lines = Array.from({ length: 24 }, (_, at) => `Line ${at + 1}.`).join("\n\n");
      await openPage(page, nido, `keyboard-last-${kind}`, `${lines}\n`);
      await endOf(page, "Line 24.");
      await keyboard.open();
      const bar = page.getByRole("toolbar", { name: "Page editing" });
      const panel = page.getByRole("listbox", { name: "Block menu" });
      const editor = page.locator(".nido-page-content [contenteditable=true]");
      const last = editor.locator("p").last();
      /** Once the toolbar sits on the keyboard or the menu, the last line is above it. */
      const inSight = async () => {
        await onKeyboard(bar);
        await settled(page);
        expect(await bottomOf(last)).toBeLessThanOrEqual(LEFT - 44);
        expect((await last.boundingBox())?.y).toBeGreaterThan(0);
      };
      await inSight();
      const open = async () => {
        await bar.getByRole("button", { name: "Add block", exact: true }).tap();
        await keyboard.close();
        await expect(panel).toBeVisible();
        await inSight();
      };
      await open();
      await bar.getByRole("button", { name: "Close block menu", exact: true }).tap();
      await keyboard.open();
      await expect(panel).toBeHidden();
      await inSight();

      await open();
      await panel.getByRole("option", { name: "Text", exact: true }).tap();
      await keyboard.open();
      await expect(panel).toBeHidden();
      await expect(editor.locator("p")).toHaveCount(25);
      await inSight();
    },
  );

  test(
    `the Move window fits above the keyboard and toasts appear at the top when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const folder = `keyboard-move-${kind}`;
      await mkdir(nido.at(`${folder}-to`), { recursive: true });
      await openPage(page, nido, folder, "Take the tram.\n");
      await page.getByRole("button", { name: "More actions", exact: true }).tap();
      await page.getByRole("menuitem", { name: "Move", exact: true }).tap();
      const dialog = page.getByRole("dialog", { name: "Move", exact: true });
      const search = dialog.getByRole("combobox").or(dialog.getByRole("textbox")).first();
      await search.tap();
      await search.fill(`${folder}-to`);
      await keyboard.open();
      await expect.poll(() => bottomOf(dialog)).toBeLessThanOrEqual(LEFT);
      await aboveKeyboard(search);
      const move = dialog.getByRole("button", { name: "Move", exact: true });
      await aboveKeyboard(move);
      await dialog.getByText(`${folder}-to`).last().tap();
      await expect(move).toBeEnabled();
      await move.tap();
      await expect(dialog).toHaveCount(0);
      await keyboard.close();

      const toast = page.getByRole("dialog", { name: /^Moved / });
      await expect(toast).toBeVisible();
      await expect.poll(() => bottomOf(toast)).toBeGreaterThan(LEFT);
      await endOf(page, "Take the tram.");
      await keyboard.open();
      await aboveKeyboard(toast);
      await expect.poll(async () => (await toast.boundingBox())?.y).toBeLessThan(LEFT / 2);
    },
  );

  test(
    `the choice picker meets the top of the keyboard when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const folder = `keyboard-choices-${kind}`;
      await mkdir(nido.at(folder, "passport"), { recursive: true });
      await writeFile(
        nido.at(folder, "page.md"),
        `---
title: Choices
nido:
  schema: nido.page.v1
  id: 01900000-0000-7000-8000-0000000d000${KINDS.indexOf(kind)}
  collection:
    fields:
      Area: { type: single-choice, choices: [{ name: Home, color: orange }, { name: Admin }] }
    views:
      - { name: All, layout: table, show: [Area] }
---
`,
      );
      await writeFile(
        nido.at(folder, "passport", "page.md"),
        "---\ntitle: Passport\nArea: Admin\n---\n",
      );
      await page.goto(`${nido.nestPath}/open?path=${folder}`);
      await page.getByRole("button", { name: "Area: Admin" }).tap();
      const field = page.getByRole("combobox", { name: "Find or create a choice for Area" });
      await field.tap();
      const background = await pageBackground(page);
      await keyboard.open();
      const panel = page.locator("[data-slot=sheet-content]").filter({ has: field });
      await settled(page);
      await onKeyboard(panel);
      await matchesBelow(panel);
      await aboveKeyboard(field);
      await aboveKeyboard(page.getByRole("option", { name: "Home" }));
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await expect.poll(() => pageBackground(page)).toBe(background);
    },
  );

  test(
    `PDF search keeps the current match visible and preserves Fit page zoom when ${where}`,
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      await page.goto(nido.nestPath);
      await openInExplorer(page, "resources", "samples", "three-pages.pdf");
      const frame = page.getByRole("region", { name: "three-pages.pdf" });
      const zoom = frame.getByRole("combobox", { name: "Zoom level" });
      await closeSidebarOverlay(page);
      await expect(zoom).toHaveValue(/%$/);
      await frame.focus();
      await page.keyboard.press("KeyF");
      await page.getByRole("button", { name: "More actions" }).last().tap();
      await page.getByRole("menuitem", { name: "Search", exact: true }).tap();
      const field = page.getByRole("search").getByRole("textbox", { name: "Search text" });
      await expect(field).toBeFocused();
      // Wait for Fit page to adjust to the search bar before recording the zoom.
      await page.waitForTimeout(500);
      const fitted = await zoom.inputValue();
      await keyboard.open();
      await field.fill("fox");
      await aboveKeyboard(frame.locator(".highlight.selected"));
      expect(await zoom.inputValue()).toBe(fitted);
    },
  );

  chatsTest(
    kind === "page"
      ? "the chat message box and search stay visible when the browser resizes the page"
      : "chat search stays visible when the keyboard covers the page",
    layout,
    async ({ page, nido }) => {
      onlyPhones(page);
      const keyboard = await phoneKeyboard(page, kind);
      const started = await page.request.post(`/v1/nests/${nido.personal.id}/chats/threads`, {
        data: {
          folder: nido.at("resources"),
          choice: { agent: "fake", model: null, effort: null, mode: null },
          message: {
            key: crypto.randomUUID(),
            text: `${Array.from({ length: 30 }, (_, at) => `Stop ${at + 1}`).join("\n")}\nThe harbor`,
          },
        },
      });
      expect(started.ok(), await started.text()).toBe(true);
      const { thread } = (await started.json()) as { thread: { id: string } };
      await page.goto(`${nido.nestPath}/chats/${thread.id}`);
      const box = page.getByRole("textbox", { name: "Message Fake agent" });
      await box.tap();
      await keyboard.open();
      // When the keyboard covers the page, the browser scrolls the message box into view. The
      // simulation can't reproduce that scroll.
      if (kind === "page") {
        await aboveKeyboard(box);
        await aboveKeyboard(page.getByRole("button", { name: /^(Send|Stop)/ }).last());
        // The keyboard shouldn't leave any extra space to scroll into below the app.
        const over = () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        await expect.poll(over).toBe(0);
      }

      await box.evaluate((at) => at.blur());
      await keyboard.close();
      await page.getByRole("button", { name: "More actions" }).last().tap();
      await page.getByRole("menuitem", { name: "Search" }).tap();
      const field = page.getByRole("search").getByRole("textbox", { name: "Search text" });
      await expect(field).toBeFocused();
      await keyboard.open();
      await field.fill("harbor");
      await aboveKeyboard(field);
      await aboveKeyboard(page.locator('[data-find-match="current"]'));
    },
  );
}
