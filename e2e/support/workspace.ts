import { expect, type Locator, type Page } from "@playwright/test";

// Narrower than this, the sidebar opens over the page, and starts closed.
const OVERLAY_WIDTH = 1024;

/** The Explorer's row for `name`, to click. */
export const explorerItem = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Explorer" }).getByRole("button", { name, exact: true });

/** The Explorer's whole row for `name`, which carries `data-hidden`. */
export const explorerRow = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Explorer" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name, exact: true }) });

/** Whether the sidebar opens over the page at this page's size. */
export const sidebarOverlays = (page: Page) =>
  (page.viewportSize()?.width ?? Infinity) < OVERLAY_WIDTH;

/**
 * Waits until every animation and transition running on the page has ended, such as the sidebar
 * sliding in or a picture easing to a new zoom, so what's measured next is where it stays.
 */
export const settled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))),
  );

/** The sidebar's overlay, on a narrow screen. */
export const sidebarOverlay = (page: Page) => page.getByRole("dialog", { name: "Left panel" });

/** The overlay while it's open; while it closes, it's still drawn, without data-open. */
const openOverlay = (page: Page) => sidebarOverlay(page).and(page.locator("[data-open]"));

/** Opens the sidebar when it's closed. Its opener is hidden from screen readers while it's open. */
export async function openSidebar(page: Page): Promise<void> {
  const opener = page.getByRole("button", { name: "Open left panel" });
  // Beside the page, its close button marks it: a Page's callouts are asides too.
  const sidebar = sidebarOverlays(page)
    ? openOverlay(page)
    : page.getByRole("button", { name: "Close left panel" });
  // Wait until the page draws one or the other, so a sidebar still loading isn't taken as open.
  await expect(opener.or(sidebar)).toBeVisible();
  if (await opener.isVisible()) await opener.click();
  await expect(sidebar).toBeVisible();
}

/**
 * On a narrow screen, closes the sidebar's overlay, which covers the page, as a person would.
 * Opening an item already closes it, so this mostly waits for it to go.
 */
export async function closeSidebarOverlay(page: Page): Promise<void> {
  if (!sidebarOverlays(page)) return;
  const open = openOverlay(page);
  if ((await open.count()) > 0)
    await open.getByRole("button", { name: "Close left panel" }).click();
  await expect(sidebarOverlay(page)).toBeHidden();
}

/**
 * Scrolls the Explorer until `row` is drawn: it draws only the rows near what's shown, and a
 * worker's Home gains folders with every journey. Past the end it starts again from the top, for
 * a row that arrives late. A row just added, as when its folder opens, gets a moment to be drawn
 * before the Explorer scrolls away from it.
 */
async function drawInExplorer(page: Page, row: Locator): Promise<void> {
  const explorer = page.getByRole("navigation", { name: "Explorer" });
  await row.waitFor({ state: "attached", timeout: 1_000 }).catch(() => undefined);
  await expect(async () => {
    if ((await row.count()) > 0) return;
    await explorer.evaluate((element) => {
      const end = element.scrollHeight - element.clientHeight;
      element.scrollTop = element.scrollTop >= end ? 0 : element.scrollTop + element.clientHeight;
    });
    expect(await row.count()).toBeGreaterThan(0);
  }).toPass();
}

/**
 * Draws `row`, then does `act` on it. The Explorer can stop drawing a row right after it's found,
 * as it settles its scroll, so `act` waits for the row only a few seconds, and both go again. Not
 * less: on a busy machine a click can land and still take over a second to return, and going
 * again then clicks a row that opening the item took away, until the journey runs out of time.
 */
async function actInExplorer(
  page: Page,
  row: Locator,
  act: (timeout: { timeout: number }) => Promise<void>,
): Promise<void> {
  await expect(async () => {
    await drawInExplorer(page, row);
    await act({ timeout: 5_000 });
  }).toPass();
}

/** Rests the pointer on `name`'s row in the Explorer, scrolling until the row is drawn. */
export async function hoverInExplorer(page: Page, name: string): Promise<void> {
  const row = explorerItem(page, name);
  await actInExplorer(page, row, (timeout) => row.hover(timeout));
}

/** Expands each folder in turn in the Explorer, opening the sidebar first when it's closed. */
export async function expandInExplorer(page: Page, ...folders: string[]): Promise<void> {
  await openSidebar(page);
  for (const folder of folders) {
    const toggle = page.getByRole("button", { name: `${folder} contents`, exact: true });
    await actInExplorer(page, toggle, async (timeout) => {
      if ((await toggle.getAttribute("aria-expanded", timeout)) !== "true") {
        await toggle.click(timeout);
      }
    });
  }
}

/** Opens the last of `names` from the Explorer, expanding the folders before it. */
export async function openInExplorer(page: Page, ...names: string[]): Promise<void> {
  const item = names.pop() ?? "";
  await expandInExplorer(page, ...names);
  await actInExplorer(page, explorerItem(page, item), (timeout) =>
    explorerItem(page, item).click(timeout),
  );
  await closeSidebarOverlay(page);
}

/** Picks the open item's mode from the Mode dropdown, after its title. */
export async function pickMode(page: Page, mode: string): Promise<void> {
  await page.getByRole("combobox", { name: "Mode" }).click();
  await page.getByRole("option", { name: mode, exact: true }).click();
}

/** The open item's title, at the top of the editor. A Page has none: it starts with its text. */
export const editorTitle = (page: Page) => page.locator("h1.nido-page-title");

/**
 * The open item's name, as the last part of the breadcrumb. A `span`: the router also marks the
 * Nest's link as the current page.
 */
export const breadcrumbItem = (page: Page) =>
  page.getByRole("navigation", { name: "Breadcrumb" }).locator('span[aria-current="page"]');

/** The element that scrolls the editor: from the title, or from a Page's text. */
export const editorScroller = (page: Page) =>
  page
    .locator("h1.nido-page-title, .nido-page-content")
    .first()
    .locator("xpath=ancestor::*[contains(@class, 'overflow-y-auto')][1]");

export const editorScroll = (page: Page) =>
  editorScroller(page).evaluate((element) => element.scrollTop);

/** A simulated touch that the test can move and release. */
export type Finger = {
  /** Send six touch moves along a straight line to the destination. */
  moveTo(point: { x: number; y: number }): Promise<void>;
  lift(): Promise<void>;
};

/** Start a single touch at `point`. Call `lift` to end it and detach the session. */
export async function touchDown(page: Page, point: { x: number; y: number }): Promise<Finger> {
  const cdp = await page.context().newCDPSession(page);
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd",
    touchPoints: { x: number; y: number }[],
  ) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  let at = point;
  await send("touchStart", [at]);
  return {
    async moveTo(to) {
      const from = at;
      for (let step = 1; step <= 6; step += 1) {
        at = {
          x: from.x + ((to.x - from.x) * step) / 6,
          y: from.y + ((to.y - from.y) * step) / 6,
        };
        await send("touchMove", [at]);
      }
    },
    async lift() {
      await send("touchEnd", []);
      await cdp.detach();
    },
  };
}

/**
 * Presses and holds one finger on `locator`'s middle for longer than a long press takes, then
 * lifts it: on a touch screen, that opens the element's menu.
 */
export async function pressAndHold(page: Page, locator: Locator): Promise<void> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("The element has no box.");
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const finger = await touchDown(page, point);
  // A long press opens the menu after 700 ms (`ContextMenuTrigger`).
  await page.waitForTimeout(1000);
  await finger.lift();
}
