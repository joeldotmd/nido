import { writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect, layout, type Nido, test } from "../support/fixtures.js";
import {
  closeSidebarOverlay,
  openInExplorer,
  openSidebar,
  sidebarOverlay,
  sidebarOverlays,
  settled,
} from "../support/workspace.js";

// Swipes are for touch screens, and only open the sidebar where it opens over the page. The
// tablet size has no touch screen of its own.
test.use({ hasTouch: true });
test.beforeEach(({ page }) => {
  test.skip(!sidebarOverlays(page), "The sidebar sits beside the page at this size.");
});

/** A Page with text to swipe across, and a table too wide for the screen. */
async function openSwipePage(page: Page, nido: Nido): Promise<void> {
  await writeFile(
    nido.at("resources/swipe-page.md"),
    `# Swipe page\n\nA paragraph to swipe across.\n\n|${" Column_name_without_spaces |".repeat(8)}\n|${" --- |".repeat(8)}\n|${" Cell |".repeat(8)}\n`,
  );
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "swipe-page.md");
  await expect(page.getByText("A paragraph to swipe across.")).toBeVisible();
}

/**
 * Swipes one finger `by` pixels sideways (to the right when positive), through the browser's own
 * touch input, starting at `from` inside `locator`, or at its middle.
 */
async function swipe(
  page: Page,
  locator: Locator,
  by: number,
  from?: { x: number; y: number },
): Promise<void> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("The element has no box.");
  const x = box.x + (from?.x ?? box.width / 2);
  const y = box.y + (from?.y ?? box.height / 2);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove", dx: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [{ x: x + dx, y }] });
  await touch("touchStart", 0);
  for (let step = 1; step <= 10; step++) await touch("touchMove", (by * step) / 10);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Waits until the page has drawn what a swipe did. */
const drawn = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/** Checks that the sidebar stays closed once the page has drawn what the swipe did. */
async function expectClosed(page: Page): Promise<void> {
  await drawn(page);
  await expect(sidebarOverlay(page)).toHaveCount(0);
}

/** Checks that the sidebar stays open once the page has drawn what the swipe did. */
async function expectOpen(page: Page): Promise<void> {
  await drawn(page);
  await expect(sidebarOverlay(page).and(page.locator("[data-open]"))).toBeVisible();
}

test(
  "opens the sidebar with a swipe from left to right across a Page or a folder",
  layout,
  async ({ page, nido }) => {
    await openSwipePage(page, nido);
    // From right to left does nothing.
    await swipe(page, page.getByText("A paragraph to swipe across."), -150);
    await expectClosed(page);
    await swipe(page, page.getByText("A paragraph to swipe across."), 150);
    await expect(sidebarOverlay(page)).toBeVisible();
    await closeSidebarOverlay(page);

    // Also while the Page is being typed in: it's no text field to a swipe.
    await page.getByText("A paragraph to swipe across.").click();
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeFocused();
    await swipe(page, page.getByText("A paragraph to swipe across."), 150);
    await expect(sidebarOverlay(page)).toBeVisible();
    await closeSidebarOverlay(page);

    // Across a folder's items, without opening the item the swipe starts on.
    await openInExplorer(page, "resources");
    // Its own address, once it has an ID: it opens at `open?path=` before.
    await expect(page).toHaveURL(/\/d\/resources-[0-9a-f]+$/);
    const folder = page.url();
    await swipe(page, page.getByRole("tabpanel"), 150);
    await expect(sidebarOverlay(page)).toBeVisible();
    expect(page.url()).toBe(folder);
  },
);

test(
  "leaves a text field, selected text, a table and the tabs row their own swipes",
  layout,
  async ({ page, nido }) => {
    await openSwipePage(page, nido);
    const paragraph = page.getByText("A paragraph to swipe across.");

    // The table scrolls instead.
    const table = page.getByRole("table");
    await table.evaluate((scroller) => (scroller.scrollLeft = 200));
    await swipe(page, table, 150);
    await expectClosed(page);
    expect(await table.evaluate((scroller) => scroller.scrollLeft)).toBeLessThan(200);

    await swipe(page, page.getByRole("tablist", { name: "Open tabs" }), 150);
    await expectClosed(page);

    await paragraph.evaluate((text) => document.getSelection()?.selectAllChildren(text));
    await swipe(page, paragraph, 150);
    await expectClosed(page);
    await page.evaluate(() => document.getSelection()?.removeAllRanges());

    // In the rename field, and anywhere while it's open for typing.
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const field = page.getByRole("textbox", { name: "Name" });
    await expect(field).toBeFocused();
    await swipe(page, field, 150);
    await expectClosed(page);
    await swipe(page, paragraph, 150);
    await expectClosed(page);
    await field.press("Escape");
    await expect(field).toBeHidden();

    // With nothing else in the way, the same swipe opens it.
    await swipe(page, paragraph, 150);
    await expect(sidebarOverlay(page)).toBeVisible();
  },
);

test("leaves a zoomed image its own drag", layout, async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "samples", "photo.png");
  const frame = page.getByRole("region", { name: "photo.png" });
  const image = frame.getByRole("img", { name: "photo.png" });
  const zoom = page.getByRole("combobox", { name: "Zoom level" });
  await zoom.click();
  await page.getByRole("option", { name: "100%" }).click();
  await expect(zoom).toHaveValue("100%");
  // Out of the zoom field, so it's the frame that keeps the swipe, not typing.
  await frame.focus();

  // The picture eases to 100% after the field shows it: measured once it's there.
  await settled(page);
  const before = await image.boundingBox();
  await swipe(page, frame, 150);
  await expectClosed(page);
  // The image moved with the finger instead.
  await expect.poll(async () => (await image.boundingBox())?.x).toBeGreaterThan(before!.x);
});

test(
  "closes the sidebar with a swipe from right to left across it or the dimmed page",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await closeSidebarOverlay(page);
    const opener = page.getByRole("button", { name: "Open left panel" });

    await openSidebar(page);
    // From left to right does nothing.
    await swipe(page, sidebarOverlay(page), 150);
    await expectOpen(page);
    await swipe(page, sidebarOverlay(page), -150);
    await expect(sidebarOverlay(page)).toHaveCount(0);
    await expect(opener).toBeFocused();

    // From the dimmed page beside it.
    await openSidebar(page);
    const dimmed = page.locator('[data-slot="sheet-overlay"]');
    const { width, height } = page.viewportSize()!;
    await swipe(page, dimmed, -150, { x: width - 16, y: height / 2 });
    await expect(sidebarOverlay(page)).toHaveCount(0);
    await expect(opener).toBeFocused();
  },
);

test(
  "leaves the Search field and a sideways scroller in the sidebar their own swipes",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openSidebar(page);
    const panel = sidebarOverlay(page);

    // Nothing in the sidebar scrolls sideways yet, so this adds a row at its top that does.
    await panel.evaluate((dialog) => {
      const row = document.createElement("div");
      row.dataset.wideRow = "";
      row.style.overflowX = "auto";
      row.style.whiteSpace = "nowrap";
      row.style.flexShrink = "0";
      row.style.padding = "12px";
      row.textContent = "wide ".repeat(100);
      dialog.prepend(row);
      row.scrollLeft = 200;
    });
    const row = panel.locator("[data-wide-row]");
    await swipe(page, row, -150);
    await expectOpen(page);
    // It scrolled instead.
    expect(await row.evaluate((element) => element.scrollLeft)).toBeGreaterThan(200);

    // In the Search dialog's field, and anywhere in the dialog while it's open for typing. The
    // dialog hides the sidebar from screen readers, and would close with it.
    await panel.getByRole("button", { name: "Search" }).click();
    const search = page.getByRole("dialog", { name: "Search" });
    const field = search.getByRole("textbox", { name: "Find by name" });
    await expect(field).toBeFocused();
    await swipe(page, field, -150);
    await expect(field).toBeFocused();
    await swipe(page, search, -150);
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await expectOpen(page);
  },
);
