import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import {
  breadcrumbItem,
  closeSidebarOverlay,
  explorerItem,
  openInExplorer,
  openSidebar,
} from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

/**
 * A link in a Page: a click opens it, and a right-click, a long press or text selected inside it
 * shows its popup. Through the real API and Core, on files in the worker's sample Home. Each
 * journey uses a folder of its own, since journeys in a worker share the Home.
 */

const PAGE = `# Trip

Book the [tram tickets](https://example.com/tram-tickets) today.

Check the [packing list](packing-list.md) before you leave.

The plan for [Saturday](#saturday) is further down.

The [flat's address](missing.md) is in the booking.

Don't press [this](javascript:alert(1)) or open [that file](file:///etc/hosts).

Call [the host](tel:+351210000000) on arrival.

## Saturday

The old town.
`;

const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const link = (page: Page, text: string) => editor(page).getByRole("link", { name: text });
const popup = (page: Page) => page.getByRole("menu");
const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Text styles" });
const mainTabs = (page: Page) =>
  page.getByRole("tablist", { name: "Open tabs", exact: true }).getByRole("tab");
const rightPanel = (page: Page) => page.getByRole("complementary", { name: "Right panel" });

/** Writes the Page with every kind of link, and a Page it links to, and opens it. */
async function openLinks(
  page: Page,
  nido: { at(...parts: string[]): string; nestPath: string },
  folder: string,
): Promise<string> {
  await mkdir(nido.at("inbox", folder));
  const file = nido.at("inbox", folder, "notes.md");
  await writeFile(file, PAGE);
  await writeFile(nido.at("inbox", folder, "packing-list.md"), "# Packing list\n");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", folder, "notes.md");
  await expect(editor(page)).toBeVisible();
  // Opening the Page writes its ID into it; the journey waits until the editor has that read.
  await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
  await expect(link(page, "tram tickets")).toBeVisible();
  return file;
}

test("a click on a web link opens it in a new tab, without the popup", async ({ page, nido }) => {
  await page.context().route("https://example.com/**", (route) => route.fulfill({ body: "ok" }));
  await openLinks(page, nido, "click-web");
  const opened = page.context().waitForEvent("page");
  await link(page, "tram tickets").click();
  await expect.poll(async () => (await opened).url()).toBe("https://example.com/tram-tickets");
  await expect(popup(page)).toBeHidden();
  await expect(editor(page).locator(".nido-link-current")).toHaveCount(0);
});

test("a click on a link to a Page opens the Page", async ({ page, nido }) => {
  await openLinks(page, nido, "click-page");
  await link(page, "packing list").click();
  await expect(breadcrumbItem(page)).toHaveText("packing-list.md");
});

test("a click on a link to a heading scrolls to it", async ({ page, nido }) => {
  await openLinks(page, nido, "click-heading");
  await link(page, "Saturday").click();
  await expect(editor(page).getByRole("heading", { name: "Saturday" })).toBeInViewport();
  await expect(popup(page)).toBeHidden();
});

test("the arrow keys move the cursor into a link and open nothing", async ({ page, nido }) => {
  await openLinks(page, nido, "keys-into");
  let opened = 0;
  page.context().on("page", () => (opened += 1));
  await editor(page)
    .getByText("Book the", { exact: false })
    .click({ position: { x: 2, y: 5 } });
  await page.keyboard.press("Home");
  for (let i = 0; i < "Book the tram".length; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect(editor(page)).toBeFocused();
  await expect(popup(page)).toBeHidden();
  expect(opened).toBe(0);
  await expect(breadcrumbItem(page)).toHaveText("notes.md");
});

test("a right-click on a web link shows where it goes, Open, Edit and Remove, and tints the link", async ({
  page,
  nido,
}) => {
  await page.context().route("https://example.com/**", (route) => route.fulfill({ body: "ok" }));
  await openLinks(page, nido, "popup-web");
  await link(page, "tram tickets").click({ button: "right" });

  await expect(popup(page)).toContainText("https://example.com/tram-tickets");
  await expect(popup(page).getByRole("menuitem")).toHaveText(["Open", "Edit", "Remove"]);
  await expect(editor(page).locator(".nido-link-current")).toHaveText("tram tickets");

  const opened = page.context().waitForEvent("page");
  await popup(page).getByRole("menuitem", { name: "Open" }).click();
  await expect.poll(async () => (await opened).url()).toBe("https://example.com/tram-tickets");
  await expect(popup(page)).toBeHidden();
  await expect(editor(page).locator(".nido-link-current")).toHaveCount(0);
});

test("Remove takes the link away and keeps its text", async ({ page, nido }) => {
  const file = await openLinks(page, nido, "popup-remove");
  await link(page, "tram tickets").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Remove" }).click();

  await expect(link(page, "tram tickets")).toHaveCount(0);
  await expect(editor(page)).toContainText("Book the tram tickets today.");
  await expect.poll(() => readFile(file, "utf8")).toContain("Book the tram tickets today.");
});

test("a right-click on a link to a Page shows its name, and Open opens it", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-page");
  await link(page, "packing list").click({ button: "right" });
  await expect(popup(page)).toContainText("packing-list.md");
  await expect(popup(page).getByRole("menuitem")).toHaveText([
    "Open",
    "Open in new tab",
    "Open in…",
    "Edit",
    "Remove",
  ]);
  await popup(page).getByRole("menuitem", { name: "Open", exact: true }).click();
  await expect(breadcrumbItem(page)).toHaveText("packing-list.md");
});

test("Open in new tab opens a linked Page in a new tab after the Page's own", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-new-tab");
  const before = await mainTabs(page).allTextContents();
  await link(page, "packing list").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in new tab" }).click();
  await expect(breadcrumbItem(page)).toHaveText("packing-list.md");
  await expect(mainTabs(page)).toHaveCount(before.length + 1);
  await expect(mainTabs(page).last()).toHaveAttribute("aria-selected", "true");
  await expect(mainTabs(page).last()).toHaveText("packing-list.md");
});

test("Open in… opens a linked Page in the right panel, and back in the main panel", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-open-in");
  const before = await mainTabs(page).allTextContents();
  await link(page, "packing list").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in…" }).click();
  await expect(page.getByRole("menuitem")).toContainText(["Main panel", "Right panel"]);
  await page.getByRole("menuitem", { name: "Right panel" }).click();

  // It shows in a tab of the right panel's own; the Page with the link stays in the main panel.
  const panel = rightPanel(page);
  await expect(panel.getByRole("heading", { name: "Packing list" })).toBeVisible();
  await expect(
    panel.getByRole("tablist", { name: "Open tabs in the right panel" }).getByRole("tab"),
  ).toHaveText(["packing-list.md"]);
  await expect(mainTabs(page)).toHaveText(before);
  await expect(mainTabs(page).filter({ hasText: "notes.md" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // From the main panel's Page again, its tab moves to the main panel.
  await link(page, "packing list").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in…" }).click();
  await page.getByRole("menuitem", { name: "Main panel" }).click();
  await expect(mainTabs(page)).toHaveCount(before.length + 1);
  await expect(mainTabs(page).filter({ hasText: "packing-list.md" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tablist", { name: "Open tabs in the right panel" })).toHaveCount(0);
});

test("Open in new tab keeps the right panel Page open and selects the new tab in the main panel", async ({
  page,
  nido,
}) => {
  const folder = "popup-new-tab-from-panel";
  await openLinks(page, nido, folder);
  const listFile = nido.at("inbox", folder, "packing-list.md");
  await writeFile(listFile, "# Packing list\n\nCheck the [weather](weather.md) first.\n");
  await writeFile(nido.at("inbox", folder, "weather.md"), "# Weather\n");
  const before = await mainTabs(page).count();
  await link(page, "packing list").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in…" }).click();
  await page.getByRole("menuitem", { name: "Right panel" }).click();
  const panel = rightPanel(page);
  const panelTabs = panel
    .getByRole("tablist", { name: "Open tabs in the right panel" })
    .getByRole("tab");
  await expect(panel.getByRole("heading", { name: "Packing list" })).toBeVisible();
  // Wait for the Page ID to reach the file before opening the next link.
  await expect.poll(() => readFile(listFile, "utf8")).toMatch(/^\s+id: \S+$/m);
  const weather = panel
    .locator(".nido-page-content [contenteditable=true]")
    .getByRole("link", { name: "weather" });
  await expect(weather).toBeVisible();

  await weather.click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in new tab" }).click();
  await expect(mainTabs(page)).toHaveCount(before + 1);
  await expect(mainTabs(page).last()).toHaveText("weather.md");
  await expect(mainTabs(page).last()).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Weather" })).toBeVisible();
  await expect(panelTabs).toHaveText(["packing-list.md"]);
});

test("a link to a heading in a Page that has a tab opens that tab at the heading, wherever it is", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("inbox", "popup-open-heading"));
  const file = nido.at("inbox", "popup-open-heading", "notes.md");
  await writeFile(file, "# Trip\n\nSee [day two](packing-list.md#day-two) first.\n");
  const filler = Array.from({ length: 60 }, (_, at) => `Item ${at + 1}.`).join("\n\n");
  await writeFile(
    nido.at("inbox", "popup-open-heading", "packing-list.md"),
    `# Packing list\n\n${filler}\n\n## Day two\n\nSocks.\n`,
  );
  await page.goto(nido.nestPath);
  // The linked Page has a tab, shown at its top, before the Page with the link opens in a new one.
  await openInExplorer(page, "inbox", "popup-open-heading", "packing-list.md");
  const dayTwo = (within: Page | Locator) => within.getByRole("heading", { name: "Day two" });
  await expect(page.getByRole("heading", { name: "Packing list" })).toBeVisible();
  await openSidebar(page);
  await explorerItem(page, "notes.md").click({ modifiers: ["ControlOrMeta"] });
  await closeSidebarOverlay(page);
  await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
  await expect(mainTabs(page).filter({ hasText: "notes.md" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const before = await mainTabs(page).count();

  // Open in new tab shows the Page's own tab, at the heading, and opens no second one.
  await link(page, "day two").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in new tab" }).click();
  await expect(mainTabs(page).filter({ hasText: "packing-list.md" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(dayTwo(page)).toBeInViewport();
  await expect(mainTabs(page)).toHaveCount(before);

  // "Open in…" › Right panel moves the tab there, at the heading.
  await mainTabs(page).filter({ hasText: "notes.md" }).click();
  await link(page, "day two").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in…" }).click();
  await page.getByRole("menuitem", { name: "Right panel" }).click();
  await expect(dayTwo(rightPanel(page))).toBeInViewport();
  await expect(mainTabs(page)).toHaveCount(before - 1);

  // With the tab in the right panel, Open in new tab shows it there, as a Ctrl+click does.
  await link(page, "day two").click({ button: "right" });
  await popup(page).getByRole("menuitem", { name: "Open in new tab" }).click();
  await expect(mainTabs(page)).toHaveCount(before - 1);
  await expect(
    rightPanel(page).getByRole("tablist", { name: "Open tabs in the right panel" }),
  ).toContainText("packing-list.md");
});

test("a right-click on a link to a heading shows the heading, and Open scrolls to it", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-heading");
  await link(page, "Saturday").click({ button: "right" });
  await expect(popup(page)).toContainText("Saturday");
  // It goes to a place in this Page, so there's no other tab or panel to open it in.
  await expect(popup(page).getByRole("menuitem")).toHaveText(["Open", "Edit", "Remove"]);
  await popup(page).getByRole("menuitem", { name: "Open" }).click();
  await expect(editor(page).getByRole("heading", { name: "Saturday" })).toBeInViewport();
});

test("a click on a broken link shows its popup: Open is dimmed and the reason shows", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-broken");
  const reasons = {
    "flat's address": "No item at this link.",
    this: "Links that run code are not allowed due to security reasons.",
    "that file": "The browser blocks links to files on this computer.",
  };
  for (const [text, reason] of Object.entries(reasons)) {
    await link(page, text).click();
    await expect(popup(page)).toContainText(reason);
    const open = popup(page).getByRole("menuitem", { name: "Open" });
    await expect(open).toHaveAttribute("aria-disabled", "true");
    await expect(open).toHaveAccessibleDescription(reason);
    await expect(popup(page).getByRole("menuitem", { name: "Remove" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(popup(page)).toBeHidden();
  }
});

test("the keyboard moves through the popup, a dimmed Open does nothing, and Escape closes it", async ({
  page,
  nido,
}) => {
  const file = await openLinks(page, nido, "popup-keys");
  await link(page, "flat's address").click();
  // The popup takes focus on the next frame. Wait after each click so the editor
  // doesn't receive the first arrow key.
  await expect(popup(page)).toBeFocused();
  const open = popup(page).getByRole("menuitem", { name: "Open" });
  const remove = popup(page).getByRole("menuitem", { name: "Remove" });
  await page.keyboard.press("ArrowDown");
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(popup(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup(page)).toBeHidden();
  await expect(editor(page)).toBeFocused();

  await link(page, "flat's address").click();
  await expect(popup(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(link(page, "flat's address")).toHaveCount(0);
  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("The flat's address is in the booking.");
});

test("Ctrl+click and a middle-click follow a link without the popup", async ({ page, nido }) => {
  await page.context().route("https://example.com/**", (route) => route.fulfill({ body: "ok" }));
  await openLinks(page, nido, "popup-follow");

  const fromCtrl = page.context().waitForEvent("page");
  await link(page, "tram tickets").click({ modifiers: ["ControlOrMeta"] });
  await expect.poll(async () => (await fromCtrl).url()).toBe("https://example.com/tram-tickets");
  await expect(popup(page)).toBeHidden();

  const fromMiddle = page.context().waitForEvent("page");
  await link(page, "tram tickets").click({ button: "middle" });
  await expect.poll(async () => (await fromMiddle).url()).toBe("https://example.com/tram-tickets");
  await expect(popup(page)).toBeHidden();
});

test("a save that lands while the popup is open leaves it open", async ({ page, nido }) => {
  const file = await openLinks(page, nido, "popup-save");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  // The save waits until the popup is open, so its answer, and the read after it, land then.
  let popupOpen!: () => void;
  const opened = new Promise<void>((resolve) => (popupOpen = resolve));
  await page.route("**/items/document/edits", async (route) => {
    await opened;
    await route.continue();
  });
  await editor(page).getByText("The old town.", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Then lunch.");
  await expect(page.getByText("Saving", { exact: true })).toBeVisible();
  await link(page, "tram tickets").click({ button: "right" });
  await expect(popup(page)).toBeVisible();
  // The folder watcher sees the save and the Page is read again, which brings the editor new
  // content.
  const readAfter = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      new URL(response.url()).pathname.endsWith("/items/document"),
  );
  popupOpen();

  await expect.poll(() => readFile(file, "utf8")).toContain("The old town. Then lunch.");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await readAfter;
  await expect(popup(page)).toBeVisible();
  await expect(editor(page).locator(".nido-link-current")).toHaveText("tram tickets");
});

test("a change from outside that takes the link away closes its popup", async ({ page, nido }) => {
  const file = await openLinks(page, nido, "popup-outside");
  await link(page, "tram tickets").click({ button: "right" });
  await expect(popup(page)).toBeVisible();

  const text = await readFile(file, "utf8");
  await writeFile(
    file,
    text.replace("[tram tickets](https://example.com/tram-tickets)", "tram tickets"),
  );
  await expect(link(page, "tram tickets")).toHaveCount(0);
  await expect(popup(page)).toBeHidden();
  await expect(editor(page).locator(".nido-link-current")).toHaveCount(0);
});

test("a link another app opens gets no popup, and Ctrl+click or a middle-click leave it to the browser", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-app");
  await link(page, "the host").click();
  await expect(popup(page)).toBeHidden();
  await link(page, "the host").click({ button: "right" });
  await expect(popup(page)).toBeHidden();
  await page.keyboard.press("Escape");
  // Opened in a new tab, a `tel:` link would show an empty tab instead of reaching its app.
  await page.evaluate(() => {
    const opened: string[] = [];
    Object.assign(window, { opened });
    window.open = (url?: string | URL) => {
      opened.push(String(url));
      return null;
    };
  });
  await link(page, "the host").click({ modifiers: ["ControlOrMeta"] });
  await link(page, "the host").click({ button: "middle" });
  await expect(popup(page)).toBeHidden();
  expect(await page.evaluate(() => Reflect.get(window, "opened"))).toEqual([]);
});

test(
  "a link at the end of a line: the popup stays inside the window, and a long address ends in an ellipsis",
  layout,
  async ({ page, nido }, testInfo) => {
    test.skip(testInfo.project.name === "tablet", "At tablet width the link starts a line");
    const href = "https://example.com/trips/lisbon/saturday/tram-tickets-for-the-old-town";
    await mkdir(nido.at("inbox", "popup-edge"));
    const file = nido.at("inbox", "popup-edge", "notes.md");
    await writeFile(
      file,
      "# Trip\n\nWe land in Lisbon at 15:40 and take the metro to the flat. Saturday is for the " +
        `old town. The day before, book the [tram tickets](${href}).\n`,
    );
    await page.goto(nido.nestPath);
    await openInExplorer(page, "inbox", "popup-edge", "notes.md");
    await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
    const width = page.viewportSize()?.width ?? 0;
    // The link starts so far right that a popup lined up with it, 280px or more wide, would run
    // past the window's edge.
    const start = (await link(page, "tram tickets").boundingBox())?.x ?? 0;
    expect(start + 280).toBeGreaterThan(width);

    await link(page, "tram tickets").click({ button: "right" });
    await expect(popup(page)).toBeVisible();
    await expect
      .poll(async () => {
        const box = await popup(page).boundingBox();
        return box ? [box.x >= 10, box.x + box.width <= width - 10] : null;
      })
      .toEqual([true, true]);
    const address = popup(page).getByTitle(href);
    await expect(address).toHaveText(href);
    expect(await address.evaluate((span) => span.scrollWidth > span.clientWidth)).toBe(true);
  },
);

test(
  "a tap on a link opens it and leaves the keyboard closed",
  layout,
  async ({ page, nido }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "Only the phone taps");
    await openLinks(page, nido, "click-tap");
    await link(page, "Saturday").tap();
    await expect(editor(page).getByRole("heading", { name: "Saturday" })).toBeInViewport();
    await expect(popup(page)).toBeHidden();
    await expect(editor(page)).not.toBeFocused();
  },
);

test(
  "a long press on a link shows its popup and leaves the keyboard closed",
  layout,
  async ({ page, nido }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "Only the phone presses long");
    await openLinks(page, nido, "popup-long-press");
    const box = await link(page, "tram tickets").boundingBox();
    if (!box) throw new Error("The link has no box.");
    // A press held for 800ms, through the browser's own gestures, as a finger makes it.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.synthesizeTapGesture", {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      duration: 800,
      gestureSourceType: "touch",
    });
    await cdp.detach();
    await expect(popup(page)).toContainText("https://example.com/tram-tickets");
    await expect(editor(page)).not.toBeFocused();
    await expect(breadcrumbItem(page)).toHaveText("notes.md");
    await page.keyboard.press("Escape");
    await expect(popup(page)).toBeHidden();
    await expect(editor(page)).not.toBeFocused();

    // A link to a Page offers a new tab, but no other panel: a phone shows one.
    const pageLink = await link(page, "packing list").boundingBox();
    if (!pageLink) throw new Error("The link has no box.");
    const again = await page.context().newCDPSession(page);
    await again.send("Input.synthesizeTapGesture", {
      x: pageLink.x + pageLink.width / 2,
      y: pageLink.y + pageLink.height / 2,
      duration: 800,
      gestureSourceType: "touch",
    });
    await again.detach();
    await expect(popup(page).getByRole("menuitem")).toHaveText([
      "Open",
      "Open in new tab",
      "Edit",
      "Remove",
    ]);
  },
);

test("text selected inside a link shows its popup; a selection past its end shows the toolbar", async ({
  page,
  nido,
}) => {
  await openLinks(page, nido, "popup-select");
  let opened = 0;
  page.context().on("page", () => (opened += 1));
  const box = await link(page, "tram tickets").boundingBox();
  if (!box) throw new Error("The link has no box.");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, y, { steps: 5 });
  await page.mouse.up();
  await expect(popup(page)).toContainText("https://example.com/tram-tickets");
  await expect(toolbar(page)).toBeHidden();
  expect(opened).toBe(0);
  await page.keyboard.press("Escape");
  await expect(popup(page)).toBeHidden();

  // From inside the link to past its end: the selection is the toolbar's, not the link's.
  await page.mouse.move(box.x + 3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 30, y, { steps: 5 });
  await page.mouse.up();
  await expect(toolbar(page)).toBeVisible();
  await expect(popup(page)).toBeHidden();
  expect(opened).toBe(0);
});

test("a right-click on a link in a table cell shows its popup, and elsewhere in the cell the table's menu", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("inbox", "popup-table"));
  const file = nido.at("inbox", "popup-table", "notes.md");
  await writeFile(
    file,
    "# Trip\n\n| Ticket | Note |\n| --- | --- |\n" +
      "| [tram](https://example.com/tram) for the old town | Saturday |\n",
  );
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "popup-table", "notes.md");
  await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);

  await link(page, "tram").click({ button: "right" });
  await expect(popup(page)).toContainText("https://example.com/tram");
  await expect(page.getByRole("menu", { name: "Table actions" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(popup(page)).toBeHidden();

  // The Menu key with the cursor in the link shows the link's popup, as a right-click does.
  const tram = await link(page, "tram").boundingBox();
  if (!tram) throw new Error("The link has no box.");
  // Just past the link's end, then two letters back into it.
  await page.mouse.click(tram.x + tram.width + 3, tram.y + tram.height / 2);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ContextMenu");
  await expect(popup(page)).toContainText("https://example.com/tram");
  await expect(page.getByRole("menu", { name: "Table actions" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(popup(page)).toBeHidden();

  await editor(page)
    .getByText("for the old town")
    .click({ button: "right", position: { x: 60, y: 5 } });
  await expect(page.getByRole("menu", { name: "Table actions" })).toBeVisible();
});
