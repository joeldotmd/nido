import { writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect, layout, type Nido, test } from "../support/fixtures.js";
import {
  closeSidebarOverlay,
  expandInExplorer,
  explorerItem,
  openInExplorer,
  openSidebar,
} from "../support/workspace.js";

/** Opens a sample file, which shows in Preview mode, and returns its frame once it's drawn. */
async function openSample(page: Page, nido: Nido, name: string): Promise<Locator> {
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "samples", name);
  const frame = page.getByRole("region", { name });
  await expect(frame).toBeVisible();
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
  return frame;
}

/** A locator's box, failing when it has none. */
async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error("The element has no box.");
  return found;
}

/** Where `inner`'s center sits from `outer`'s, in whole pixels; less than a pixel counts as 0. */
async function offCenter(outer: Locator, inner: Locator): Promise<number[]> {
  const [a, b] = await Promise.all([box(outer), box(inner)]);
  return [b.x + b.width / 2 - (a.x + a.width / 2), b.y + b.height / 2 - (a.y + a.height / 2)].map(
    (offset) => Math.trunc(offset) || 0,
  );
}

test("fills the whole area under the bar with the file's frame", layout, async ({ page, nido }) => {
  const frame = await openSample(page, nido, "sample.png");
  const area = page.locator("[data-fills-area]");
  // The frame is the area, which takes all of the space under the bar, with none kept for a
  // scrollbar.
  expect(await box(frame)).toEqual(await box(area));
  expect(await box(area)).toEqual(await box(area.locator("xpath=..")));
  expect((await box(frame)).height).toBeGreaterThan(0);
});

test(
  "shows a small image at its own size, centered in the frame",
  layout,
  async ({ page, nido }) => {
    const frame = await openSample(page, nido, "sample.png");
    const image = frame.getByRole("img", { name: "sample.png" });
    const { width, height } = await box(image);
    expect([width, height]).toEqual([32, 32]);
    expect(await offCenter(frame, image)).toEqual([0, 0]);
  },
);

test(
  "fits an SVG to the frame, 16px in from its edges, centered",
  layout,
  async ({ page, nido }) => {
    const frame = await openSample(page, nido, "sample.svg");
    const image = frame.getByRole("img", { name: "sample.svg" });
    const area = await box(frame);
    const side = Math.min(area.width, area.height) - 32;
    // It's placed once the area's size is known, a frame after it's drawn.
    await expect.poll(async () => Math.round((await box(image)).width)).toBe(Math.round(side));
    const { width, height } = await box(image);
    expect(Math.abs(width - side)).toBeLessThan(1);
    expect(Math.abs(height - side)).toBeLessThan(1);
    expect(await offCenter(frame, image)).toEqual([0, 0]);
  },
);

/** Clicks a PDF's control: its button, or its item in More controls when there's no room for it. */
async function clickControl(page: Page, name: string) {
  const controls = page.getByRole("toolbar", { name: "Preview controls" });
  const button = controls.getByRole("button", { name, exact: true });
  if (await button.isVisible()) {
    // The pointer shows controls that have faded out.
    await button.hover({ force: true });
    return button.click();
  }
  await controls.getByRole("button", { name: "More controls" }).click();
  await page.getByRole("menu", { name: "More controls" }).getByText(name, { exact: true }).click();
}

/** The zoom field's value as a number, 125 for "125%". */
async function zoomValue(zoom: Locator): Promise<number> {
  return Number((await zoom.inputValue()).replace("%", ""));
}

test("reads a PDF page by page, zooms it and keeps its place while its tab is open", async ({
  page,
  nido,
}) => {
  const frame = await openSample(page, nido, "three-pages.pdf");
  const controls = page.getByRole("toolbar", { name: "Preview controls" });
  const pageNumber = controls.getByRole("spinbutton", { name: "Page number" });
  const zoom = controls.getByRole("combobox", { name: "Zoom level" });
  const said = frame.locator('[aria-live="polite"]');
  await expect(frame.getByText("Field notes")).toBeVisible();
  await expect(pageNumber).toHaveValue("1");

  await clickControl(page, "Go to next page");
  await expect(pageNumber).toHaveValue("2");
  await expect(said).toHaveText("Page 2 of 3");
  await pageNumber.fill("9");
  await pageNumber.press("Enter");
  await expect(pageNumber).toHaveValue("3");

  // Fit width, up to 125%, then 0 for 100% and F to fit the page, with focus on the frame.
  const opened = await zoomValue(zoom);
  expect(opened).toBeLessThanOrEqual(125);
  await frame.focus();
  await page.keyboard.press("Digit0");
  await expect(zoom).toHaveValue("100%");
  await page.keyboard.press("KeyF");
  await expect.poll(() => zoomValue(zoom)).toBeLessThan(100);

  // Ctrl with the wheel zooms the PDF at the pointer, not the page.
  const fitted = await zoomValue(zoom);
  const area = await box(frame);
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(() => zoomValue(zoom)).toBeGreaterThan(fitted);
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  // Another tab and back: the PDF is where it was left.
  await zoom.click();
  await page.getByRole("option", { name: "200%" }).click();
  await expect(zoom).toHaveValue("200%");
  await pageNumber.fill("2");
  await pageNumber.press("Enter");
  await expect(pageNumber).toHaveValue("2");
  const tabList = page.getByRole("tablist", { name: "Open tabs" });
  await expandInExplorer(page, "resources", "samples");
  await explorerItem(page, "sample.png").click({ modifiers: ["ControlOrMeta"] });
  // On a narrow screen, the sidebar opens over the tabs row.
  await closeSidebarOverlay(page);
  await tabList.getByRole("tab", { name: "sample.png", exact: true }).click();
  await expect(page.getByRole("region", { name: "sample.png" })).toBeVisible();
  await tabList.getByRole("tab", { name: "three-pages.pdf", exact: true }).click();
  await expect(pageNumber).toHaveValue("2");
  await expect(zoom).toHaveValue("200%");
});

test("finds text in a PDF and goes to a page from its thumbnails", async ({ page, nido }) => {
  const frame = await openSample(page, nido, "three-pages.pdf");
  const controls = page.getByRole("toolbar", { name: "Preview controls" });
  const pageNumber = controls.getByRole("spinbutton", { name: "Page number" });
  await clickControl(page, "Search");
  const search = frame.getByRole("search");
  const text = search.getByRole("textbox", { name: "Search text" });
  await expect(text).toBeFocused();
  await text.fill("fox");
  await expect(search.getByText("1/2")).toBeVisible();
  await expect(pageNumber).toHaveValue("2");
  await expect(frame.locator('[aria-live="polite"]')).toHaveText("Match 1 of 2");
  await text.press("Enter");
  await expect(search.getByText("2/2")).toBeVisible();
  // Each match scrolls into view inside the reader, never the page around it.
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
  await text.fill("zebra");
  await expect(search.getByText("0/0")).toBeVisible();
  await text.press("Escape");
  await expect(search).toHaveCount(0);

  await clickControl(page, "Show thumbnails");
  const thumbnails = frame.getByRole("navigation", { name: "Thumbnails" });
  await expect(thumbnails.getByRole("button")).toHaveCount(3);
  await expect(thumbnails.getByRole("button", { name: "Page 2" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await thumbnails.getByRole("button", { name: "Page 3" }).click();
  await expect(pageNumber).toHaveValue("3");
});

test("opens PDF search with Ctrl/Cmd+F or the phone menu", layout, async ({ page, nido }) => {
  const frame = await openSample(page, nido, "three-pages.pdf");
  await expect(frame.getByRole("toolbar", { name: "Preview controls" })).toBeVisible();
  const phone = page.viewportSize()!.width < 640;
  const more = page.getByRole("button", { name: "More actions" }).last();
  if (phone) {
    await more.click();
    await page.getByRole("menuitem", { name: "Search", exact: true }).click();
  } else {
    await page.keyboard.press("ControlOrMeta+KeyF");
  }
  const search = page.getByRole("search");
  const field = search.getByRole("textbox", { name: "Search text" });
  await expect(field).toBeFocused();
  await field.fill("fox");
  await expect(search).toContainText("1/2");
  // Matches use the same amber and blue as in chats and code files.
  await expect(frame.locator(".highlight.selected")).toHaveCSS(
    "background-color",
    "rgba(226, 170, 40, 0.33)",
  );
  await expect(frame.locator(".highlight:not(.selected)")).toHaveCSS(
    "background-color",
    "rgba(92, 121, 226, 0.2)",
  );
  await search.getByRole("button", { name: "Find next" }).click();
  await expect(search).toContainText("2/2");
  const [area, row] = await Promise.all([box(frame), box(search)]);
  if (phone) {
    // The bar sits between the title row and the PDF, and the controls stay in view.
    const title = await box(more);
    expect(row.y).toBeGreaterThanOrEqual(title.y + title.height);
    expect(row.y + row.height).toBeLessThanOrEqual(area.y);
    await expect(frame.getByRole("toolbar", { name: "Preview controls" })).toBeInViewport();
  } else {
    // Check the same 16px inset as in chats and code files.
    expect(row.y - area.y).toBeCloseTo(16, 0);
    expect(area.x + area.width - (row.x + row.width)).toBeCloseTo(16, 0);
  }
  await search.getByRole("button", { name: "Close search" }).click();
  await expect(search).toHaveCount(0);
  await expect(more).toBeVisible();
});

test("keeps Fit page zoom when search opens the phone keyboard", layout, async ({ page, nido }) => {
  test.skip(page.viewportSize()!.width >= 640, "Only phones have an on-screen keyboard.");
  // Simulate the phone keyboard by shrinking the visual viewport.
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), {
      height: window.innerHeight,
      scale: 1,
      offsetTop: 0,
    });
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  });
  const frame = await openSample(page, nido, "three-pages.pdf");
  const zoom = frame.getByRole("combobox", { name: "Zoom level" });
  await frame.focus();
  await page.keyboard.press("Digit0");
  await expect(zoom).toHaveValue("100%");
  await page.keyboard.press("KeyF");
  await expect.poll(() => zoomValue(zoom)).toBeLessThan(100);
  await page.getByRole("button", { name: "More actions" }).last().click();
  await page.getByRole("menuitem", { name: "Search", exact: true }).click();
  const field = page.getByRole("search").getByRole("textbox", { name: "Search text" });
  await expect(field).toBeFocused();
  // Wait for Fit page to adjust to the search bar before simulating the keyboard.
  await page.waitForTimeout(500);
  const fitted = await zoomValue(zoom);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.assign(viewport, { height: window.innerHeight - 300 });
    viewport.dispatchEvent(new Event("resize"));
  });
  await field.fill("fox");
  const match = frame.locator(".highlight.selected");
  const keyboardTop = page.viewportSize()!.height - 300;
  await expect
    .poll(async () => {
      const { y, height } = await box(match);
      return y + height;
    })
    .toBeLessThanOrEqual(keyboardTop);
  await page.waitForTimeout(500);
  expect(await zoomValue(zoom)).toBe(fitted);
});

test("says a damaged PDF can't be shown, and still offers it to download", async ({
  page,
  nido,
}) => {
  await page.route("**/raw?*", async (route) => {
    if (!route.request().url().includes("sample.pdf")) return route.fallback();
    await route.fulfill({ contentType: "application/pdf", body: "%PDF-1.7\nnot really a PDF" });
  });
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "samples", "sample.pdf");
  await expect(page.getByText("Unable to show this PDF.")).toBeVisible();
  await expect(page.getByText("The file is damaged.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Download" })).toBeVisible();
});

test("keeps the placeholder over the area until the browser has drawn the image", async ({
  page,
  nido,
}) => {
  // The image's bytes wait until released, so the browser can't draw it yet.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/raw?*", async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "samples", "sample.png");
  const area = page.locator("[data-fills-area]");
  const placeholder = area.locator('[data-slot="skeleton"]');
  await expect(placeholder).toBeVisible();
  await expect(area.locator('[data-slot="loading-bar"]')).toBeAttached();
  expect(await box(placeholder)).toEqual(await box(area));
  // The image is already there, hidden under the placeholder until it's drawn.
  const image = area.getByRole("img", { name: "sample.png", includeHidden: true });
  await expect(image).toBeAttached();
  await expect(image).toBeHidden();

  release();
  await expect(image).toBeVisible();
  await expect(placeholder).toHaveCount(0);
  await expect(area.locator('[data-slot="loading-bar"]')).toHaveCount(0);
});

/** An SVG with only a viewBox, which browsers size differently, some as 0 × 0. */
const VIEWBOX_ONLY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 40"><rect width="10" height="40" fill="teal"/></svg>\n';

test(
  "fits an SVG that has only a viewBox, keeping the viewBox's proportions",
  layout,
  async ({ page, nido }) => {
    await writeFile(nido.at("inbox", "viewbox-only.svg"), VIEWBOX_ONLY_SVG);
    await page.goto(nido.nestPath);
    await openInExplorer(page, "inbox", "viewbox-only.svg");
    const frame = page.getByRole("region", { name: "viewbox-only.svg" });
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
    const image = frame.getByRole("img", { name: "viewbox-only.svg" });
    const area = await box(frame);
    // Fit, SVGs' Opening zoom: 16px in from the frame's edges, four times as high as wide.
    const height = Math.min(area.height - 32, (area.width - 32) * 4);
    await expect.poll(async () => Math.round((await box(image)).height)).toBe(Math.round(height));
    expect(Math.abs((await box(image)).width - height / 4)).toBeLessThan(1);
    expect(await offCenter(frame, image)).toEqual([0, 0]);
  },
);

test("zooms an image with the controls and the wheel, and drags it once it's larger", async ({
  page,
  nido,
}) => {
  const frame = await openSample(page, nido, "photo.png");
  const image = frame.getByRole("img", { name: "photo.png" });
  const controls = page.getByRole("toolbar", { name: "Preview controls" });
  const zoom = controls.getByRole("combobox", { name: "Zoom level" });
  // 2000 × 1500 fits the area at first.
  const fitted = Number((await zoom.inputValue()).replace("%", ""));
  expect(fitted).toBeLessThan(100);

  await zoom.click();
  await page.getByRole("option", { name: "100%" }).click();
  await expect(zoom).toHaveValue("100%");
  await expect.poll(async () => Math.round((await box(image)).width)).toBe(2000);

  // Dragging moves it, and it can't leave the area.
  const before = await box(image);
  const area = await box(frame);
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width / 2 + 5000, area.y + area.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = await box(image);
  expect(after.x).toBeGreaterThan(before.x);
  expect(Math.round(after.x)).toBe(Math.round(area.x + 16));

  // Ctrl with the wheel zooms the image at the pointer, not the page.
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(zoom).toHaveValue("125%");
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  // With focus on the frame, 1 fits again.
  await frame.focus();
  await page.keyboard.press("Digit1");
  await expect(zoom).toHaveValue(`${fitted}%`);
});

test("opens an image again at its Opening zoom after its tab closes", async ({ page, nido }) => {
  await openSample(page, nido, "photo.png");
  const tabList = page.getByRole("tablist", { name: "Open tabs" });
  const zoom = page.getByRole("combobox", { name: "Zoom level" });
  const fitted = await zoom.inputValue();
  await zoom.click();
  await page.getByRole("option", { name: "100%" }).click();
  await expect(zoom).toHaveValue("100%");

  // Another tab, so the photo's can close; then the photo opens again, in a tab of its own.
  await expandInExplorer(page, "resources", "samples");
  await explorerItem(page, "sample.png").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabList.getByRole("tab", { name: "sample.png", exact: true })).toBeVisible();
  // On a narrow screen, the sidebar opens over the tabs row.
  await closeSidebarOverlay(page);
  await tabList.getByRole("tab", { name: "photo.png", exact: true }).click({ button: "middle" });
  await expect(tabList.getByRole("tab", { name: "photo.png", exact: true })).toHaveCount(0);
  await openInExplorer(page, "resources", "samples", "photo.png");
  await expect(page.getByRole("region", { name: "photo.png" })).toBeVisible();
  await expect(zoom).toHaveValue(fitted);
});

test(
  "opens an image again at its Opening zoom after the last tab closes, maximized",
  layout,
  async ({ page, nido }) => {
    await openSample(page, nido, "photo.png");
    const tabList = page.getByRole("tablist", { name: "Open tabs" });
    await expect(tabList.getByRole("tab")).toHaveCount(1);
    const zoom = page.getByRole("combobox", { name: "Zoom level" });
    const fitted = await zoom.inputValue();
    await zoom.click();
    await page.getByRole("option", { name: "100%" }).click();
    await expect(zoom).toHaveValue("100%");

    // Closing the last tab restores the layout while the photo is still drawn, and leaves no tab.
    // The main panel's Maximize, in the page's own row; side panels have their own.
    await page.locator('[data-panel="main"]').getByRole("button", { name: "Maximize" }).click();
    await tabList.getByRole("tab", { name: "photo.png", exact: true }).press("Delete");
    await expect(page.getByRole("heading", { name: "No open tabs" })).toBeVisible();
    await openInExplorer(page, "resources", "samples", "photo.png");
    await expect(page.getByRole("region", { name: "photo.png" })).toBeVisible();
    await expect(zoom).toHaveValue(fitted);
  },
);

test("plays a video with sound from a click, and keeps its controls and keys in full screen", async ({
  page,
  nido,
}) => {
  const frame = await openSample(page, nido, "clip.webm");
  const video = frame.locator("video");
  const controls = page.getByRole("toolbar", { name: "Preview controls" });
  const inFullScreen = (locator: Locator) =>
    locator.evaluate((element) => document.fullscreenElement?.contains(element) ?? false);

  // A real click plays it with its sound on.
  await controls.getByRole("button", { name: "Play" }).click();
  await expect
    .poll(() => video.evaluate((player: HTMLVideoElement) => player.currentTime))
    .toBeGreaterThan(0);
  expect(await video.evaluate((player: HTMLVideoElement) => player.muted)).toBe(false);

  // Full screen shows the video with its controls, and their menu opens inside it.
  await controls.getByRole("button", { name: "Full screen" }).click();
  await expect.poll(() => inFullScreen(video)).toBe(true);
  expect(await inFullScreen(controls)).toBe(true);
  await expect(controls.getByRole("button", { name: "Exit full screen" })).toBeVisible();
  await controls.getByRole("button", { name: "More controls" }).click();
  const menu = page.getByRole("menu", { name: "More controls" });
  await expect(menu).toBeVisible();
  expect(await inFullScreen(menu)).toBe(true);
  await controls.getByRole("button", { name: "More controls" }).click();
  await expect(menu).toBeHidden();

  // A click on the video gives the frame the keys: K plays and pauses, F leaves full screen.
  const { x, y, width, height } = await box(video);
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(frame).toBeFocused();
  const paused = await video.evaluate((player: HTMLVideoElement) => player.paused);
  await page.keyboard.press("KeyK");
  await expect
    .poll(() => video.evaluate((player: HTMLVideoElement) => player.paused))
    .toBe(!paused);
  await page.keyboard.press("KeyF");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test("plays an audio file with sound from a click, under its cover and over its waveform", async ({
  page,
  nido,
}) => {
  const frame = await openSample(page, nido, "song.mp3");
  const audio = frame.locator("audio");
  const controls = page.getByRole("toolbar", { name: "Preview controls" });
  await expect(frame.getByRole("img", { name: "Cover art" })).toBeVisible();
  await expect(frame.getByText("Evening Walk")).toBeVisible();
  await expect(controls.locator('[data-waveform="ready"]')).toBeVisible();

  // A real click plays it with its sound on.
  await controls.getByRole("button", { name: "Play" }).click();
  await expect
    .poll(() => audio.evaluate((player: HTMLAudioElement) => player.currentTime))
    .toBeGreaterThan(0);
  expect(await audio.evaluate((player: HTMLAudioElement) => player.muted)).toBe(false);

  // A click on the cover gives the frame the keys: K plays and pauses.
  await frame.getByRole("img", { name: "Cover art" }).click();
  await expect(frame).toBeFocused();
  const paused = await audio.evaluate((player: HTMLAudioElement) => player.paused);
  await page.keyboard.press("KeyK");
  await expect
    .poll(() => audio.evaluate((player: HTMLAudioElement) => player.paused))
    .toBe(!paused);
});

for (const [name, element] of [
  ["clip.webm", "video"],
  ["song.mp3", "audio"],
] as const) {
  test(`shows ${name} again paused at the time it was left`, async ({ page, nido }) => {
    const frame = await openSample(page, nido, name);
    const media = frame.locator(element);
    const time = () => media.evaluate((player: HTMLMediaElement) => player.currentTime);
    const controls = page.getByRole("toolbar", { name: "Preview controls" });
    await controls.getByRole("button", { name: "Play" }).click();
    await expect.poll(time).toBeGreaterThan(1);
    await controls.getByRole("button", { name: "Pause" }).click();
    const left = await time();

    // Another tab, then back.
    const tabList = page.getByRole("tablist", { name: "Open tabs" });
    await openSidebar(page);
    await explorerItem(page, "sample.png").click({ modifiers: ["ControlOrMeta"] });
    await closeSidebarOverlay(page);
    await expect(page.getByRole("region", { name: "sample.png" })).toBeVisible();
    await tabList.getByRole("tab", { name, exact: true }).click();
    await expect.poll(async () => Math.abs((await time()) - left)).toBeLessThan(0.1);
    expect(await media.evaluate((player: HTMLMediaElement) => player.paused)).toBe(true);
  });
}
