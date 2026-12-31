import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { editorSelection, endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, layout, test } from "../support/fixtures.js";
import { explorerItem } from "../support/workspace.js";

const filler = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => `Line ${from + index} of the walk.`).join("\n\n");

const TRIP = `The **lan**tern is by the door.

${filler(1, 40)}

| Item | Where |
| - | - |
| Lantern | Shelf |

${filler(41, 40)}

:::{note} Before dark
Light the lántern.
:::

${filler(81, 40)}

<details>
<summary>Spare lantern</summary>
</details>

${filler(121, 40)}
`;

const editor = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");
const search = (page: Page) => page.getByRole("search");
const field = (page: Page) => search(page).getByRole("textbox", { name: "Search text" });
const phoneLayout = (page: Page) => page.viewportSize()!.width < 640;
const matches = (page: Page) => editor(page).locator(".nido-page-match");
const current = (page: Page) => editor(page).locator('[data-find-match="current"]');

async function openSearch(page: Page) {
  if (phoneLayout(page)) {
    await page.getByRole("button", { name: "More actions" }).last().click();
    await page.getByRole("menuitem", { name: "Search", exact: true }).click();
  } else {
    await page.keyboard.press("ControlOrMeta+KeyF");
  }
  await expect(field(page)).toBeFocused();
}

test(
  "finds text in tables, callouts, and HTML source without saving the page",
  layout,
  async ({ page, nido }) => {
    const { file, opened } = await openPage(page, nido, `find-${page.viewportSize()!.width}`, TRIP);
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && request.url().includes("/items/")) {
        writes.push(request.url());
      }
    });
    await openSearch(page);
    await field(page).fill("lantern");
    await expect(search(page)).toContainText("1/4");
    // “lantern” counts as one match even though only “lan” is bold.
    await expect(current(page)).toHaveText(["lan", "tern"]);
    await expect(current(page).first()).toHaveCSS(
      "background-image",
      /rgba\(226, 170, 40, 0\.33\)/,
    );
    const top = await search(page).boundingBox();

    for (const [count, holder] of [
      ["2/4", "table"],
      ["3/4", ".nido-callout"],
      ["4/4", ".nido-opaque"],
    ] as const) {
      await search(page).getByRole("button", { name: "Find next" }).click();
      await expect(search(page)).toContainText(count);
      await expect(editor(page).locator(`${holder} [data-find-match="current"]`)).toBeInViewport();
    }
    // The bar stays in place while the page scrolls.
    expect(await search(page).boundingBox()).toEqual(top);
    await field(page).press("Enter");
    await expect(search(page)).toContainText("1/4");
    await expect(current(page).first()).toBeInViewport();

    await field(page).fill("zebra");
    await expect(search(page).getByText("0/0")).toBeVisible();
    await expect(matches(page)).toHaveCount(0);
    await field(page).press("Escape");
    await expect(search(page)).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(writes).toEqual([]);
    expect(await readFile(file, "utf8")).toBe(opened);
  },
);

test("highlights matches as they scroll into view", async ({ page, nido }) => {
  await openPage(page, nido, "find-scroll", `${filler(1, 200)}\n`);
  await openSearch(page);
  await field(page).fill("walk");
  await expect(search(page)).toContainText("1/200");
  // The count covers the whole page even before the last match is drawn.
  expect(await matches(page).count()).toBeLessThan(200);
  await expect(
    editor(page).locator('.nido-page-match:not([data-find-match="current"])').first(),
  ).toHaveCSS("background-image", /rgba\(92, 121, 226, 0\.2\)/);
  const last = editor(page).getByText("Line 200 of the walk.");
  await expect(last.locator(".nido-page-match")).toHaveCount(0);
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator(".nido-page-match")).toHaveText("walk");
});

test("updates matches as you edit and undo with search open", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "find-typing", "Pack the lantern.\n\nThen go.\n");
  await endOf(page, "Then go.");
  await openSearch(page);
  await field(page).fill("lantern");
  await expect(search(page)).toContainText("1/1");
  await field(page).press("Escape");
  await page.keyboard.press("F3");
  await expect(field(page)).toHaveValue("lantern");
  await endOf(page, "Then go.");
  await page.keyboard.type(" Light the lantern.", { delay: 30 });
  await expect(search(page)).toContainText("1/2");
  await expect(matches(page)).toHaveCount(2);
  await page.keyboard.press("F3");
  await expect(search(page)).toContainText("2/2");
  await expect.poll(() => saved(page, file)).toContain("Then go. Light the lantern.\n");
  // One undo should remove the typed text even after moving to another match.
  await page.keyboard.press(`${mod}+z`);
  await expect(editor(page)).not.toContainText("Light the lantern.");
  await expect(search(page)).toContainText("1/1");
});

test("selects the current match when you close search", async ({ page, nido }) => {
  const { file } = await openPage(
    page,
    nido,
    "find-cursor",
    "Pack the lantern.\n\nLight the **lan**tern.\n\nThen go.\n",
  );
  const end = { text: "Then go.", offset: 8 };
  await endOf(page, "Then go.");
  await openSearch(page);
  // If nothing matches, the cursor stays in place.
  await field(page).fill("zebra");
  await expect(search(page)).toContainText("0/0");
  await field(page).press("Escape");
  await expect(editor(page)).toBeFocused();
  expect(await editorSelection(page)).toEqual({ from: end, to: end });

  // The cursor stays where you click, even with a match elsewhere.
  await openSearch(page);
  await field(page).fill("lantern");
  await expect(search(page)).toContainText("1/2");
  await endOf(page, "Then go.");
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(editor(page)).toBeFocused();
  expect(await editorSelection(page)).toEqual({ from: end, to: end });

  // If you click or type in the page after F3, closing search leaves the cursor there.
  const close = page.getByRole("button", { name: "Close search" });
  const stepInPage = async () => {
    await openSearch(page);
    await expect(search(page)).toContainText("1/2");
    await endOf(page, "Then go.");
    await page.keyboard.press("F3");
    await expect(search(page)).toContainText("2/2");
    await expect(editor(page)).toBeFocused();
  };
  await stepInPage();
  await endOf(page, "Pack the lantern.");
  await close.click();
  const first = { text: "Pack the lantern.", offset: 17 };
  await expect(editor(page)).toBeFocused();
  expect(await editorSelection(page)).toEqual({ from: first, to: first });
  await stepInPage();
  await page.keyboard.type("!");
  await close.click();
  const typed = { text: "Then go.!", offset: 9 };
  await expect(editor(page)).toBeFocused();
  expect(await editorSelection(page)).toEqual({ from: typed, to: typed });

  // The cursor stays in place when you open and close search without searching.
  await openSearch(page);
  await expect(search(page)).toContainText("1/2");
  await field(page).press("Escape");
  await expect(editor(page)).toBeFocused();
  expect(await editorSelection(page)).toEqual({ from: typed, to: typed });

  // Escape selects the second match, so typing replaces it.
  await openSearch(page);
  await expect(search(page)).toContainText("1/2");
  await field(page).press("Enter");
  await expect(search(page)).toContainText("2/2");
  await field(page).press("Escape");
  await expect(editor(page)).toBeFocused();
  const text = "Light the lantern.";
  expect(await editorSelection(page)).toEqual({
    from: { text, offset: 10 },
    to: { text, offset: 17 },
  });
  await page.keyboard.type("lamp");
  await expect.poll(() => saved(page, file)).toMatch(/Light the \**lamp\**\./);

  // A sidebar row has focus when you open search. Once you type in the page,
  // closing search leaves focus in the page.
  const row = explorerItem(page, "notes.md");
  for (const closeSearch of [
    () => close.click(),
    async () => {
      await openSearch(page);
      await field(page).press("Escape");
    },
  ]) {
    await row.click();
    await expect(row).toBeFocused();
    await openSearch(page);
    await field(page).fill("lantern");
    await expect(search(page)).toContainText("1/1");
    await endOf(page, "Then go.!");
    await page.keyboard.type("?");
    await closeSearch();
    await expect(editor(page)).toBeFocused();
    await page.keyboard.press("Backspace");
    expect(await editorSelection(page)).toEqual({ from: typed, to: typed });
  }
});

test("keeps a match at the end of the first line clear of the bar", async ({ page, nido }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  const text =
    "Pack the lantern, two blankets, and the tram tickets. The old lantern is by the door.\n";
  await openPage(page, nido, "find-top", text);
  const line = editor(page).locator("p").first();
  const before = await line.boundingBox();
  await openSearch(page);
  await field(page).fill("door");
  await expect(search(page)).toContainText("1/1");
  const bar = (await search(page).boundingBox())!;
  await expect
    .poll(async () => (await current(page).boundingBox())!.y)
    .toBeGreaterThanOrEqual(bar.y + bar.height);
  await field(page).press("Escape");
  await expect.poll(() => line.boundingBox()).toEqual(before);
});

test("keeps the last line in place when search closes at the end of a page", async ({
  page,
  nido,
}) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await openPage(page, nido, "find-end", `${filler(1, 80)}\n\nThe lantern is here.\n`);
  await openSearch(page);
  await field(page).fill("lantern");
  await expect(search(page)).toContainText("1/1");
  const line = editor(page).locator("p").last();
  // Scroll to the end and wait until the blocks there have their full height.
  let before = 0;
  await expect(async () => {
    before = await line.evaluate(async (element) => {
      const scroller = element.closest<HTMLElement>(".overflow-y-auto")!;
      scroller.scrollTop = scroller.scrollHeight;
      await new Promise((done) => setTimeout(done, 200));
      const left = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
      return left <= 1 ? element.getBoundingClientRect().top : 0;
    });
    expect(before).toBeGreaterThan(0);
  }).toPass();
  await field(page).press("Escape");
  await expect(search(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
});

test(
  "brings the match above the phone keyboard on a page that fits the screen",
  layout,
  async ({ page, nido }) => {
    test.skip(!phoneLayout(page), "Only phones have an on-screen keyboard.");
    // Simulate the phone keyboard by shrinking the visual viewport.
    await page.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), {
        height: window.innerHeight,
        scale: 1,
        offsetTop: 0,
      });
      Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    });
    const keyboard = (height: number) =>
      page.evaluate((taken) => {
        const viewport = window.visualViewport!;
        Object.assign(viewport, { height: window.innerHeight - taken });
        viewport.dispatchEvent(new Event("resize"));
      }, height);
    await openPage(page, nido, "find-short", `${filler(1, 9)}\n\nThe lantern is here.\n`);
    await openSearch(page);
    await field(page).fill("lantern");
    await expect(search(page)).toContainText("1/1");
    await keyboard(300);
    const bottom = async () => {
      const box = (await current(page).boundingBox())!;
      return box.y + box.height;
    };
    await expect.poll(bottom).toBeLessThanOrEqual(page.viewportSize()!.height - 299);
  },
);
