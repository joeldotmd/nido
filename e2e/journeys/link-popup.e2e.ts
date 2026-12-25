import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { breadcrumbItem, openInExplorer } from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

/**
 * A link's popup in a Page, through the real API and Core, on files in the worker's sample Home.
 * Each journey uses a folder of its own, since journeys in a worker share the Home.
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

test("a click on a web link shows where it goes, Open, Edit and Remove, and tints the link", async ({
  page,
  nido,
}) => {
  await page.context().route("https://example.com/**", (route) => route.fulfill({ body: "ok" }));
  await openLinks(page, nido, "popup-web");
  await link(page, "tram tickets").click();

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
  await link(page, "tram tickets").click();
  await popup(page).getByRole("menuitem", { name: "Remove" }).click();

  await expect(link(page, "tram tickets")).toHaveCount(0);
  await expect(editor(page)).toContainText("Book the tram tickets today.");
  await expect.poll(() => readFile(file, "utf8")).toContain("Book the tram tickets today.");
});

test("a link to a Page shows its name, and Open opens it", async ({ page, nido }) => {
  await openLinks(page, nido, "popup-page");
  await link(page, "packing list").click();
  await expect(popup(page)).toContainText("packing-list.md");
  await popup(page).getByRole("menuitem", { name: "Open" }).click();
  await expect(breadcrumbItem(page)).toHaveText("packing-list.md");
});

test("a link to a heading shows the heading, and Open scrolls to it", async ({ page, nido }) => {
  await openLinks(page, nido, "popup-heading");
  await link(page, "Saturday").click();
  await expect(popup(page)).toContainText("Saturday");
  await popup(page).getByRole("menuitem", { name: "Open" }).click();
  await expect(editor(page).getByRole("heading", { name: "Saturday" })).toBeInViewport();
});

test("on a broken link Open is dimmed and the reason shows", async ({ page, nido }) => {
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
  await link(page, "tram tickets").click();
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
  await link(page, "tram tickets").click();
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

    await link(page, "tram tickets").click();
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
  "a tap on a link shows the popup and leaves the keyboard closed",
  layout,
  async ({ page, nido }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "Only the phone taps");
    await openLinks(page, nido, "popup-tap");
    await link(page, "tram tickets").tap();
    await expect(popup(page)).toContainText("https://example.com/tram-tickets");
    await expect(editor(page)).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(popup(page)).toBeHidden();
    await expect(editor(page)).not.toBeFocused();
  },
);
