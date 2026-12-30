import { mkdir, rm, writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { compactId } from "@nido/core/addresses";
import { largePageBody } from "@nido/core/testing";
import {
  closeSidebarOverlay,
  expandInExplorer,
  explorerItem,
  openInExplorer,
  openSidebar,
  pressAndHold,
  sidebarOverlays,
  breadcrumbItem,
  editorScroll,
  editorScroller,
  editorTitle,
  pickMode,
  settled,
} from "../support/workspace.js";
import { expect, layout, type Nido, test } from "../support/fixtures.js";

/** The syntax tour Page's address. */
const tourAddress = (nido: Nido) =>
  `${nido.nestPath}/p/syntax-tour-${compactId(nido.personal.pageIds["resources/syntax-tour"]!)}`;

test("opens the Nest, its folders and each mode", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await expect(editorTitle(page)).toHaveText("Personal");

  await openInExplorer(page, "resources");
  await expect(editorTitle(page)).toHaveText("resources");
  await expect(page.getByRole("link", { name: "syntax-tour", exact: true })).toBeVisible();

  await openInExplorer(page, "resources", "syntax-tour");
  await expect(page).toHaveURL(new RegExp(`${tourAddress(nido)}$`));
  await expect(page.getByRole("heading", { name: "Syntax Tour", exact: true })).toBeVisible();

  await pickMode(page, "Source");
  await expect(page).toHaveURL(/\?mode=source$/);
  await expect(page.getByText("A paragraph with **bold**")).toBeVisible();
  await pickMode(page, "Contents");
  await expect(page).toHaveURL(/\?mode=contents$/);
  // The Page's own `page.md` isn't listed among its contents.
  await expect(page.getByText("Nothing inside")).toBeVisible();
  await pickMode(page, "Page");
  await expect(page.getByRole("heading", { name: "Syntax Tour", exact: true })).toBeVisible();

  await openInExplorer(page, "resources", "samples", "sample.png");
  await expect(page.getByRole("img", { name: "sample.png" })).toBeVisible();
});

test("opens a file of a type Nido doesn't know in Source, and one that isn't text as a file card", async ({
  page,
  nido,
}) => {
  // A folder no other journey uses: the worker's Home holds their files too.
  const folder = "unknown-types-journey";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(nido.at(folder, "Makefile"), "build:\n\tbun run build\n");
    await page.goto(nido.nestPath);

    await openInExplorer(page, folder, "Makefile");
    await expect(page.locator(".nido-source-viewer")).toContainText("bun run build");

    // sample.zip's name says no more than Makefile's, but reading it finds bytes, not text.
    await openInExplorer(page, "resources", "samples", "sample.zip");
    await expect(page.getByText("This file isn't text.")).toBeVisible();
    await expect(page.locator(".nido-source-viewer")).toHaveCount(0);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test(
  "picks a mode right after opening an item from the sidebar",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "syntax-tour");
    await expect(page.getByRole("heading", { name: "Syntax Tour", exact: true })).toBeVisible();
    // Where the sidebar opens over the page, focus goes back to its opener, whose tooltip stays
    // closed after a click so it doesn't cover the Mode dropdown.
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await pickMode(page, "Source");
    await expect(page).toHaveURL(/\?mode=source$/);
  },
);

test(
  "opens an item's details in the right panel, beside the page or over it from the right edge",
  layout,
  async ({ page, nido }) => {
    const width = page.viewportSize()!.width;
    const showDetails = async () => {
      await page.getByRole("button", { name: "More actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "View details" }).click();
    };
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "syntax-tour");
    const title = page.getByRole("heading", { name: "Syntax Tour", exact: true });
    await expect(title).toBeVisible();
    await showDetails();

    if (sidebarOverlays(page)) {
      const panel = page.getByRole("dialog", { name: "Right panel" });
      await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();
      // Slid in to the right edge, and on a phone it fills the screen.
      await expect.poll(async () => Math.round(rightEdge(await panel.boundingBox()))).toBe(width);
      if (width < 640) expect(Math.round((await panel.boundingBox())!.x)).toBe(0);
      await expectLabelAbove(panel);
      await panel.getByRole("button", { name: "Close right panel" }).click();
      await expect(panel).toBeHidden();
      return;
    }

    const panel = page.getByRole("complementary", { name: "Right panel" });
    await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();
    await expectLabelAbove(panel);
    // Beside the page, at the right edge, and wider after its edge moves left.
    // The main panel; the left panel's list is a tab panel too.
    const main = page.locator("#workspace-tabpanel");
    await expect(main).toBeVisible();
    expect(rightEdge(await main.boundingBox())).toBeLessThanOrEqual((await panel.boundingBox())!.x);
    expect(Math.round(rightEdge(await panel.boundingBox()))).toBe(width);
    const before = (await panel.boundingBox())!.width;
    // The menu gives focus back to its button once it has finished closing, so the edge takes it
    // after that.
    await expect(page.getByRole("button", { name: "More actions", exact: true })).toBeFocused();
    await panel.getByRole("separator", { name: "Right panel width" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect.poll(async () => (await panel.boundingBox())!.width).toBe(before + 16);

    // Closed and after a reload, it opens again at that width.
    await panel.getByRole("button", { name: "Close right panel" }).click();
    await expect(panel).toBeHidden();
    await page.reload();
    await expect(title).toBeVisible();
    await showDetails();
    await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();
    expect((await panel.boundingBox())!.width).toBe(before + 16);
  },
);

test(
  "opens the right panel from its button on the shown tab's details, and keeps it open after a reload",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    // The Nest's top folder has details too.
    const open = page.getByRole("button", { name: "Open right panel" });
    await expect(open).toBeEnabled();
    // The button starts disabled. Once the item loads, hover must work on the button itself.
    if (page.viewportSize()!.width >= 1024) {
      await open.hover();
      await expect(page.getByRole("tooltip")).toHaveText("Open right panel");
      await page.mouse.move(0, 0);
    }
    await openInExplorer(page, "resources", "syntax-tour");
    await expect(page.getByRole("heading", { name: "Syntax Tour", exact: true })).toBeVisible();
    await open.click();

    if (sidebarOverlays(page)) {
      const panel = page.getByRole("dialog", { name: "Right panel" });
      await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();
      // No Maximize where the panel opens over the page.
      await expect(panel.getByRole("button", { name: "Maximize" })).toHaveCount(0);
      await panel.getByRole("button", { name: "Close right panel" }).click();
      await expect(panel).toBeHidden();
      await expect(open).toBeFocused();
      return;
    }

    const panel = page.getByRole("complementary", { name: "Right panel" });
    await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();
    await expect(panel.getByRole("tab", { name: "Details" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.reload();
    await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();

    // Maximized, it fills the window, and Restore brings the rest back.
    const maximize = panel.getByRole("button", { name: "Maximize" });
    await maximize.click();
    await expect(page.locator("#workspace-tabpanel")).toBeHidden();
    await expect(page.getByRole("complementary", { name: "Left panel" })).toBeHidden();
    await expect(panel.getByRole("button", { name: "Close right panel" })).toHaveCount(0);
    await maximize.click();
    await expect(page.locator("#workspace-tabpanel")).toBeVisible();

    // A tab with nothing for Details closes it and dims its button, until one with details shows.
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    await expect(panel).toBeHidden();
    await expect(open).toBeDisabled();
    await page.getByRole("button", { name: "Go back" }).click();
    await expect(panel.getByRole("heading", { name: "syntax-tour" })).toBeVisible();
  },
);

/** Details puts the path's label above its value. */
async function expectLabelAbove(panel: Locator) {
  const label = (await panel.getByText("Path", { exact: true }).boundingBox())!;
  const value = (await panel.getByRole("button", { name: /^Copy path / }).boundingBox())!;
  expect(label.y + label.height).toBeLessThanOrEqual(value.y);
}

/** Where a box ends on the right. */
const rightEdge = (box: { x: number; width: number } | null) => (box ? box.x + box.width : NaN);

/** How far the dev servers' strip pushes the page down. An installed copy has no strip. */
const devStrip = (page: Page) =>
  page.evaluate(
    () =>
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--nido-dev-strip-height"),
      ) || 0,
  );

/**
 * Checks that a side panel's Close, at `close`, is at the top of its activity bar, `bar`, above
 * the bar's views, and that the panel's top row, holding `inRow`, starts beside the bar.
 */
async function closeAtTopOfBar(close: Box, bar: Locator, inRow: Locator, side: "left" | "right") {
  const views = (await bar.boundingBox())!;
  const row = (await inRow.boundingBox())!;
  expect(close.y + close.height).toBeLessThanOrEqual(views.y);
  expect(close.x).toBeGreaterThanOrEqual(views.x - 1);
  expect(close.x + close.width).toBeLessThanOrEqual(views.x + views.width + 1);
  if (side === "left") expect(row.x).toBeGreaterThanOrEqual(views.x + views.width);
  else expect(row.x + row.width).toBeLessThanOrEqual(views.x);
}
type Box = { x: number; y: number; width: number; height: number };

test(
  "keeps the left panel's toggle at the top left, at the top of its activity bar, open or closed",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    // Measured once the overlay has slid in or out.
    await openSidebar(page);
    const close = page.getByRole("button", { name: "Close left panel" });
    await settled(page);
    const at = (await close.boundingBox())!;
    await closeAtTopOfBar(
      at,
      page.getByRole("tablist", { name: "Left panel views" }),
      page.getByRole("button", { name: /^Choose Nest/ }),
      "left",
    );
    await close.click();
    const open = page.getByRole("button", { name: "Open left panel" });
    await expect(open).toBeVisible();
    await settled(page);
    // The dev servers' strip pushes the page down, and the overlay covers it.
    const strip = await devStrip(page);
    expect(await open.boundingBox()).toEqual({
      ...at,
      y: at.y + (sidebarOverlays(page) ? strip : 0),
    });

    // On a phone, Close gets focus as the panel opens, but a tap doesn't show its tooltip.
    if (page.viewportSize()!.width < 640) {
      await open.tap();
      await expect(close).toBeFocused();
      await page.waitForTimeout(500);
      await expect(page.getByRole("tooltip")).toHaveCount(0);
    }
  },
);

test(
  "keeps the right panel's toggle at the top right, at the top of its activity bar, open or closed",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    const open = page.getByRole("button", { name: "Open right panel" });
    await expect(open).toBeEnabled();
    await settled(page);
    const openAt = (await open.boundingBox())!;
    await open.click();
    const panel = page
      .getByRole("complementary", { name: "Right panel" })
      .or(page.getByRole("dialog", { name: "Right panel" }));
    const close = panel.getByRole("button", { name: "Close right panel" });
    await expect(close).toBeVisible();
    // Measured once the overlay has slid in.
    await settled(page);
    const at = (await close.boundingBox())!;
    await closeAtTopOfBar(
      at,
      panel.getByRole("tablist", { name: "Right panel views" }),
      panel.getByRole("heading", { name: "Personal" }),
      "right",
    );
    // The dev servers' strip pushes the page down, and the overlay covers it.
    const strip = await devStrip(page);
    const over = await page.getByRole("dialog", { name: "Right panel" }).isVisible();
    expect(at).toEqual({ ...openAt, y: openAt.y - (over ? strip : 0) });
    await close.click();
    await expect(open).toBeVisible();
  },
);

test(
  "keeps the activity bar available to reopen a panel except on phones",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await expect(editorTitle(page)).toHaveText("Personal");
    if (!sidebarOverlays(page))
      await page.getByRole("button", { name: "Close left panel" }).click();
    const bar = page.getByRole("tablist", { name: "Left panel views" });
    const main = page.locator('section[data-panel="main"]');
    const { width } = page.viewportSize()!;
    if (width < 640) {
      // A phone has no room for it.
      await expect(page.getByRole("button", { name: "Open left panel" })).toBeVisible();
      await expect(bar).toHaveCount(0);
      expect((await main.boundingBox())!.width).toBe(width);
      return;
    }
    await expect(bar).toBeVisible();
    expect((await main.boundingBox())!.width).toBe(width - 96);
    // Still there after a reload.
    await page.reload();
    await expect(editorTitle(page)).toHaveText("Personal");
    await expect(page.getByRole("button", { name: "Open left panel" })).toBeVisible();

    // Settings opens, and the panel stays closed.
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open left panel" })).toBeVisible();

    const address = page.url();
    await bar.getByRole("tab", { name: "Pages" }).click();
    const panel = page.getByRole(sidebarOverlays(page) ? "dialog" : "complementary", {
      name: "Left panel",
    });
    await expect(panel.getByRole("tab", { name: "Pages" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // The icon of the list that's showing closes the panel, and opens it again.
    await panel.getByRole("tab", { name: "Pages" }).click();
    await expect(panel).toHaveCount(0);
    await bar.getByRole("tab", { name: "Pages" }).click();
    await panel.getByRole("button", { name: "Close left panel" }).click();
    await expect(panel).toHaveCount(0);
    expect(page.url()).toBe(address);
    await expect(page.getByRole("button", { name: "Open left panel" })).toBeFocused();

    // A tab kept in the panel opens it too.
    await page
      .getByRole("tablist", { name: "Open tabs", exact: true })
      .getByRole("tab", { name: "Personal" })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Left panel" }).click();
    const kept = panel.getByRole("tablist", { name: "Open tabs in the left panel" });
    await expect(kept).toBeVisible();
    await panel.getByRole("button", { name: "Close left panel" }).click();
    await expect(panel).toHaveCount(0);
    await bar.getByRole("tab", { name: "Personal" }).click();
    await expect(kept).toBeVisible();
  },
);

test("resizes the left panel from its edge and keeps its width after a reload", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  const panel = page.getByRole("complementary", { name: "Left panel" });
  await expect(panel).toBeVisible();
  const before = (await panel.boundingBox())!.width;
  expect(before).toBe(296);
  // The edge is the panel's right one: the arrow to the right widens it.
  await panel.getByRole("separator", { name: "Left panel width" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await panel.boundingBox())!.width).toBe(before + 32);
  // The main panel starts where the left panel ends.
  const main = page.locator("#workspace-tabpanel");
  expect((await main.boundingBox())!.x).toBeGreaterThanOrEqual(before + 32);

  await page.reload();
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox())!.width).toBe(before + 32);
});

test("lets the left panel expand until the main panel reaches its minimum width", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  const panel = page.getByRole("complementary", { name: "Left panel" });
  const main = page.locator('section[data-panel="main"]');
  await expect(panel).toBeVisible();
  // End takes all the room the main panel can give: there's no largest width.
  await panel.getByRole("separator", { name: "Left panel width" }).focus();
  await page.keyboard.press("End");
  await expect.poll(async () => Math.round((await main.boundingBox())!.width)).toBe(240);
  const widest = (await panel.boundingBox())!.width;
  expect(widest).toBeGreaterThan(480);
  // Home narrows it to that same smallest width.
  await page.keyboard.press("Home");
  await expect.poll(async () => (await panel.boundingBox())!.width).toBe(240);
  await page.keyboard.press("End");
  await page.reload();
  await expect(panel).toBeVisible();
  expect((await panel.boundingBox())!.width).toBe(widest);
});

test(
  "switches lists from the activity bar without navigating away from the current page",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openSidebar(page);
    const contexts = page.getByRole("tablist", { name: "Left panel views" });
    const width = page.viewportSize()?.width ?? 0;
    // On a phone, the bar and the list fill the screen.
    if (width < 640) {
      const panel = page.getByRole("dialog", { name: "Left panel" });
      // It slides in from the left, and while it moves its box is a fraction off. Once it has
      // stopped, it starts at the left edge and is as wide as the screen.
      await expect
        .poll(async () => {
          const box = await panel.boundingBox();
          return box && { x: box.x, width: box.width };
        })
        .toEqual({ x: 0, width });
    }

    // Choosing a context only shows its list: the main panel stays.
    await contexts.getByRole("tab", { name: "Pages" }).click();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await expect(pages).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/?$`));

    await contexts.getByRole("tab", { name: "Projects" }).click();
    await expect(page.getByRole("navigation", { name: "Projects" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/?$`));

    await contexts.getByRole("tab", { name: "Explorer" }).click();
    await expect(explorerItem(page, "resources")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/?$`));
    await expect(editorTitle(page)).toHaveText("Personal");

    // Browsing the list leaves the main panel; opening an item shows it.
    await page.getByRole("button", { name: "resources contents", exact: true }).click();
    await expect(explorerItem(page, "samples")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/?$`));
    await contexts.getByRole("tab", { name: "Pages" }).click();
    // Pages searches the whole Nest's Pages, in place of its tree.
    const searchPages = page.getByRole("textbox", { name: "Search pages" });
    // It finds a Page by the title it shows, as well as by its name.
    await searchPages.fill("syntax tour");
    const results = page.getByRole("list", { name: "Search results" });
    // Each Page by its title.
    await expect(results.getByRole("button", { name: /^Syntax Tour/ }).first()).toBeVisible();
    await searchPages.fill("");
    // Its tree opens its own folders: resources, open in the Explorer, is closed here.
    const resources = pages.getByRole("button", { name: "resources contents", exact: true });
    await expect(resources).toHaveAttribute("aria-expanded", "false");
    await resources.click();
    await pages.getByRole("button", { name: "Syntax Tour", exact: true }).click();
    await closeSidebarOverlay(page);
    await expect(page).toHaveURL(new RegExp(`${tourAddress(nido)}$`));
  },
);

test("moves Pages above Explorer by holding it, keeps the order after a reload, moves it down past the last, and shows and moves it in Settings", async ({
  page,
  nido,
  request,
}) => {
  await page.goto(nido.nestPath);
  await openSidebar(page);
  const contexts = page.getByRole("tablist", { name: "Left panel views" });
  const shownOrder = () =>
    contexts.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => tab.ariaLabel));
  const pages = contexts.getByRole("tab", { name: "Pages" });
  const explorer = contexts.getByRole("tab", { name: "Explorer" });
  await expect.poll(shownOrder).toEqual(["Explorer", "Pages", "Projects", "Chats"]);
  try {
    // Press and hold Pages until it lifts, drag it onto Explorer's place, and let go.
    const from = (await pages.boundingBox())!;
    const to = (await explorer.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await expect(pages).toHaveAttribute("data-held", "true");
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(shownOrder).toEqual(["Pages", "Explorer", "Projects", "Chats"]);
    // The hold chose nothing.
    await expect(explorer).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/?$`));

    await page.reload();
    await openSidebar(page);
    await expect.poll(shownOrder).toEqual(["Pages", "Explorer", "Projects", "Chats"]);

    // Drag Pages past Chats, the last, and let go below the contexts, in the bar's empty space.
    const chats = contexts.getByRole("tab", { name: "Chats" });
    const top = (await pages.boundingBox())!;
    const last = (await chats.boundingBox())!;
    await page.mouse.move(top.x + top.width / 2, top.y + top.height / 2);
    await page.mouse.down();
    await expect(pages).toHaveAttribute("data-held", "true");
    await page.mouse.move(last.x + last.width / 2, last.y + last.height + 60, { steps: 8 });
    await page.mouse.up();
    await expect(pages).not.toHaveAttribute("data-held");
    await expect.poll(shownOrder).toEqual(["Explorer", "Projects", "Chats", "Pages"]);

    // Settings lists the same order, and Restore defaults puts it back.
    await page.getByRole("button", { name: "Settings" }).first().click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.getByRole("button", { name: "Appearance" }).click();
    const order = settings.getByRole("list", { name: "Left panel" });
    await expect(order.getByRole("listitem")).toHaveText([
      /^Explorer/,
      /^Projects/,
      /^Chats/,
      /^Pages/,
    ]);
    await settings.getByRole("button", { name: "Restore defaults" }).click();
    await expect(order.getByRole("listitem")).toHaveText([
      /^Explorer/,
      /^Pages/,
      /^Projects/,
      /^Chats/,
    ]);

    // A row in Settings moves the same way: hold Projects and drag it above Explorer. Escape
    // during a hold only puts the row back, and leaves Settings open.
    const row = (name: string) => order.getByRole("listitem").filter({ hasText: name });
    const projectsRow = row("Projects");
    const held = (await projectsRow.boundingBox())!;
    const above = (await row("Explorer").boundingBox())!;
    await page.mouse.move(held.x + 40, held.y + held.height / 2);
    await page.mouse.down();
    await expect(projectsRow).toHaveAttribute("data-held", "true");
    await page.mouse.move(held.x + 40, above.y + above.height / 2, { steps: 8 });
    await page.keyboard.press("Escape");
    await expect(projectsRow).not.toHaveAttribute("data-held");
    await page.mouse.up();
    await expect(settings).toBeVisible();
    await expect(order.getByRole("listitem")).toHaveText([
      /^Explorer/,
      /^Pages/,
      /^Projects/,
      /^Chats/,
    ]);
    await page.mouse.move(held.x + 40, held.y + held.height / 2);
    await page.mouse.down();
    await expect(projectsRow).toHaveAttribute("data-held", "true");
    await page.mouse.move(held.x + 40, above.y + above.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(order.getByRole("listitem")).toHaveText([
      /^Projects/,
      /^Explorer/,
      /^Pages/,
      /^Chats/,
    ]);
    await page.keyboard.press("Escape");
    await expect.poll(shownOrder).toEqual(["Projects", "Explorer", "Pages", "Chats"]);
  } finally {
    await request.patch(`${nido.webUrl}/v1/settings`, { data: { unset: ["layout.views"] } });
  }
});

test("names an item, and shows it in its mode, from the folder it was opened from while it loads", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "samples");
  await expect(editorTitle(page)).toHaveText("samples");
  // The title shows from the explorer's name before the folder loads; wait for its listing, or the
  // hold below would catch the folder's own answer too.
  const script = page.getByRole("link", { name: "script.ts", exact: true });
  await expect(script).toBeVisible();

  // The item's own answer waits until released, so the loading page stays.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/v1/items/**", async (route) => {
    await held;
    await route.continue();
  });
  await script.click();
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs.getByRole("link", { name: "samples" })).toBeVisible();
  await expect(crumbs).toContainText("script.ts");
  // Its name says it's code, so it waits in Source, its first mode, not in Preview.
  await expect(page.getByRole("status").filter({ hasText: "Loading “script.ts”" })).toBeAttached();
  await expect(page.locator(".nido-source-viewer")).toBeVisible();

  release();
  await expect(page.locator(".nido-source-viewer")).toContainText("greeting");
});

test(
  "opens items in the current tab, and in a new tab on Ctrl+click or from the menu",
  layout,
  async ({ page, nido }) => {
    const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
    await page.goto(nido.nestPath);
    await expect(tabs).toHaveText(["Personal"]);

    // On a narrow screen, each open closes the sidebar's overlay, so it opens again for the next.
    await openSidebar(page);
    await explorerItem(page, "resources").click();
    await expect(editorTitle(page)).toHaveText("resources");
    await expect(tabs).toHaveText(["resources"]);

    await openSidebar(page);
    await explorerItem(page, "areas").click({ modifiers: ["ControlOrMeta"] });
    await expect(editorTitle(page)).toHaveText("areas");
    await expect(tabs).toHaveText(["resources", "areas"]);

    await openSidebar(page);
    await explorerItem(page, "inbox").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open in new tab" }).click();
    await expect(editorTitle(page)).toHaveText("inbox");
    await expect(tabs).toHaveText(["resources", "areas", "inbox"]);

    // The Menu key and Shift+F10 open the same menu under the item, and Escape gives focus back. A
    // menu too tall to fit under it moves up just enough to stay in the window, still over the item.
    await openSidebar(page);
    const row = explorerItem(page, "resources");
    await settled(page);
    const rowBox = (await row.boundingBox())!;
    const rowMiddle = rowBox.y + rowBox.height / 2;
    const { width: windowWidth, height: windowHeight } = page.viewportSize()!;
    for (const key of ["Shift+F10", "ContextMenu"]) {
      await row.focus();
      await page.keyboard.press(key);
      const menu = page.getByRole("menu", { name: "Actions for resources" });
      await expect(menu).toBeVisible();
      await settled(page);
      const menuBox = (await menu.boundingBox())!;
      const menuBottom = menuBox.y + menuBox.height;
      expect(menuBox.y).toBeLessThan(rowMiddle + rowBox.height);
      expect(menuBottom).toBeGreaterThan(rowMiddle);
      if (menuBox.y < rowBox.y) expect(menuBottom).toBeGreaterThan(windowHeight - 1);
      // With no room on the right, as on a phone, it ends at the item instead of starting there.
      const menuRight = menuBox.x + menuBox.width;
      expect(menuBox.x).toBeLessThan(rowBox.x + rowBox.width);
      expect(menuRight).toBeGreaterThan(rowBox.x);
      if (menuBox.x < rowBox.x - 4) {
        expect(rowBox.x + rowBox.width / 2 + menuBox.width).toBeGreaterThan(windowWidth);
        expect(menuRight).toBeLessThanOrEqual(rowBox.x + rowBox.width);
      }
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(row).toBeFocused();
    }
  },
);

test("closes a tab and shows the tab used last", layout, async ({ page, nido }) => {
  const tabList = page.getByRole("tablist", { name: "Open tabs" });
  const tabs = tabList.getByRole("tab");
  const tab = (name: string) => tabList.getByRole("tab", { name, exact: true });
  // The close button sits after its tab, out of the tab order and hidden from screen readers.
  const closeButton = (name: string) => tab(name).locator("xpath=following-sibling::button");
  await page.goto(nido.nestPath);
  await expect(tabs).toHaveText(["Personal"]);

  await openSidebar(page);
  await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabs).toHaveText(["Personal", "resources"]);
  await openSidebar(page);
  await explorerItem(page, "areas").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabs).toHaveText(["Personal", "resources", "areas"]);
  // On a narrow screen, the sidebar opens over the tabs row.
  await closeSidebarOverlay(page);
  await tab("Personal").click();
  await expect(editorTitle(page)).toHaveText("Personal");
  await tab("areas").click();
  await expect(editorTitle(page)).toHaveText("areas");

  // Personal was used after resources, so it shows, though resources is next to areas.
  await closeButton("areas").click();
  await expect(tabs).toHaveText(["Personal", "resources"]);
  await expect(editorTitle(page)).toHaveText("Personal");
  await expect(tab("Personal")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Personal")).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Closed “areas”" })).toBeAttached();

  // A middle-click closes a tab that isn't shown, and changes nothing else.
  await tab("resources").click({ button: "middle" });
  await expect(tabs).toHaveText(["Personal"]);
  await expect(editorTitle(page)).toHaveText("Personal");

  // Delete closes the focused tab.
  await expandInExplorer(page);
  await explorerItem(page, "inbox").click({ modifiers: ["ControlOrMeta"] });
  await expect(editorTitle(page)).toHaveText("inbox");
  await closeSidebarOverlay(page);
  await tab("inbox").focus();
  await page.keyboard.press("Delete");
  await expect(tabs).toHaveText(["Personal"]);
  await expect(editorTitle(page)).toHaveText("Personal");
  await expect(tab("Personal")).toBeFocused();

  await page.reload();
  await expect(tabs).toHaveText(["Personal"]);
});

test(
  "closes tabs from a tab's menu: a right-click, Shift+F10, or a press and hold on a phone",
  layout,
  async ({ page, nido }) => {
    const tabList = page.getByRole("tablist", { name: "Open tabs" });
    const tabs = tabList.getByRole("tab");
    const tab = (name: string) => tabList.getByRole("tab", { name, exact: true });
    await page.goto(nido.nestPath);
    await expect(tabs).toHaveText(["Personal"]);
    for (const name of ["resources", "areas", "inbox"]) {
      await openSidebar(page);
      await explorerItem(page, name).click({ modifiers: ["ControlOrMeta"] });
      await expect(editorTitle(page)).toHaveText(name);
    }
    await expect(tabs).toHaveText(["Personal", "resources", "areas", "inbox"]);
    // On a narrow screen, the sidebar opens over the tabs row.
    await closeSidebarOverlay(page);

    // Shift+F10 on a tab opens its menu. Closing the tabs to its right shows it, since the tab
    // shown closes.
    await tab("resources").focus();
    await page.keyboard.press("Shift+F10");
    const menu = page.getByRole("menu", { name: "Actions for resources tab" });
    await expect(menu).toBeVisible();
    await menu.getByRole("menuitem", { name: "Close tabs to the right" }).click();
    await expect(tabs).toHaveText(["Personal", "resources"]);
    await expect(editorTitle(page)).toHaveText("resources");
    await expect(tab("resources")).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "Closed 2 tabs" })).toBeAttached();

    // Closing the others from a tab's right-click menu.
    await tab("Personal").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close other tabs" }).click();
    await expect(tabs).toHaveText(["Personal"]);
    await expect(editorTitle(page)).toHaveText("Personal");
    await page.reload();
    await expect(tabs).toHaveText(["Personal"]);

    // Close all tabs, from the last tab's menu: the row has no button for it. On a phone, a press
    // and hold opens it.
    await expect(page.getByRole("button", { name: "Tab actions" })).toHaveCount(0);
    if (page.viewportSize()!.width < 640) await pressAndHold(page, tab("Personal"));
    else await tab("Personal").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Close all tabs" }).click();
    await expect(page.getByRole("heading", { name: "No open tabs" })).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/no-tabs$`));
    await expect(tabs).toHaveCount(0);
  },
);

test(
  "puts Maximize before More actions on the page and removes Tab actions from the tab row",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "syntax-tour");
    const main = page.locator('[data-panel="main"]');
    const tabRow = main.locator("header").first();
    await expect(tabRow.getByRole("tab", { name: "Syntax Tour" })).toBeVisible();
    await expect(tabRow.getByRole("button", { name: "Maximize" })).toHaveCount(0);
    await expect(tabRow.getByRole("button", { name: "Tab actions" })).toHaveCount(0);

    // From the row's end inward: More actions, then Maximize, level with each other.
    const maximize = main.getByRole("button", { name: "Maximize" });
    const more = main.getByRole("button", { name: "More actions" });
    await expect(maximize.locator("xpath=following::button[1]")).toHaveAttribute(
      "aria-label",
      "More actions",
    );
    const [maximizeBox, moreBox] = [(await maximize.boundingBox())!, (await more.boundingBox())!];
    expect(maximizeBox.x + maximizeBox.width).toBeLessThanOrEqual(moreBox.x);
    expect(Math.abs(maximizeBox.y - moreBox.y)).toBeLessThan(1);

    await maximize.click();
    await expect(maximize).toHaveAttribute("aria-pressed", "true");
    await maximize.click();
    await expect(maximize).toHaveAttribute("aria-pressed", "false");
  },
);

test.describe("the phone tip", () => {
  test.use({ tipsSeen: false });

  test(
    "tells a phone once that a tab's menu opens with a press and hold, the first time two tabs are open",
    layout,
    async ({ page, nido }) => {
      const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
      const tip = page.getByRole("note", { name: "Tip" });
      await page.goto(nido.nestPath);
      await expect(tabs).toHaveText(["Personal"]);
      await expect(tip).toHaveCount(0);
      await openSidebar(page);
      await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
      await closeSidebarOverlay(page);
      await expect(tabs).toHaveText(["Personal", "resources"]);
      if (page.viewportSize()!.width >= 640) {
        await expect(tip).toHaveCount(0);
        // A mouse still opens the menu with a right-click at phone width.
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(page.getByRole("button", { name: "Open left panel" })).toBeVisible();
        await expect(tip).toHaveCount(0);
        return;
      }

      await expect(tip).toHaveText(
        /Press and hold a tab for more options, such as Close other tabs\./,
      );
      // It sits below the page's own row, which stays in view. Its More actions comes before the
      // list's own.
      await expect(
        page
          .locator('[data-panel="main"]')
          .getByRole("button", { name: "More actions", exact: true })
          .first(),
      ).toBeInViewport();
      await tip.getByRole("button", { name: "Got it" }).click();
      await expect(tip).toHaveCount(0);
      await page.reload();
      await expect(tabs).toHaveText(["Personal", "resources"]);
      await expect(tip).toHaveCount(0);
    },
  );
});

test("reopens closed tabs, a group at once, and remembers them across reloads", async ({
  page,
  nido,
}) => {
  const tabList = page.getByRole("tablist", { name: "Open tabs" });
  const tabs = tabList.getByRole("tab");
  const tab = (name: string) => tabList.getByRole("tab", { name, exact: true });
  const reopenItem = page.getByRole("menuitem", { name: "Reopen closed tab" });
  const status = (text: string) => page.getByRole("status").filter({ hasText: text });
  await page.goto(nido.nestPath);
  await expect(tabs).toHaveText(["Personal"]);
  for (const name of ["resources", "areas"]) {
    await openSidebar(page);
    await explorerItem(page, name).click({ modifiers: ["ControlOrMeta"] });
    await expect(editorTitle(page)).toHaveText(name);
  }
  await expect(tabs).toHaveText(["Personal", "resources", "areas"]);
  // On a narrow screen, the sidebar opens over the tabs row.
  await closeSidebarOverlay(page);

  // One tab closes, then the others together.
  await tab("resources").click({ button: "middle" });
  await expect(tabs).toHaveText(["Personal", "areas"]);
  await tab("areas").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close all tabs" }).click();
  await expect(page.getByRole("heading", { name: "No open tabs" })).toBeFocused();

  // After a reload, the empty panel's button brings the group back, with areas shown again.
  await page.reload();
  await page.getByRole("button", { name: "Reopen closed tab" }).click();
  await expect(tabs).toHaveText(["Personal", "areas"]);
  await expect(editorTitle(page)).toHaveText("areas");
  await expect(tab("areas")).toBeFocused();
  await expect(status("Reopened 2 tabs")).toBeAttached();

  // After another reload, the tab closed before them comes back at its place, from a tab's menu.
  await page.reload();
  await expect(tabs).toHaveText(["Personal", "areas"]);
  await tab("Personal").click({ button: "right" });
  await reopenItem.click();
  await expect(tabs).toHaveText(["Personal", "resources", "areas"]);
  await expect(editorTitle(page)).toHaveText("resources");
  await expect(tab("resources")).toBeFocused();
  await expect(status("Reopened “resources”")).toBeAttached();

  // From the page, Alt+W closes the tab shown and Alt+Shift+T brings it back.
  await editorTitle(page).click();
  await page.keyboard.press("Alt+KeyW");
  await expect(tabs).toHaveText(["Personal", "areas"]);
  await expect(status("Closed “resources”")).toBeAttached();
  await page.keyboard.press("Alt+Shift+KeyT");
  await expect(tabs).toHaveText(["Personal", "resources", "areas"]);
  await expect(editorTitle(page)).toHaveText("resources");

  await tab("resources").click({ button: "right" });
  await expect(reopenItem).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  // An item gone since it closed shows its page, and makes no tab.
  await mkdir(nido.at("gone"));
  try {
    await expandInExplorer(page);
    await explorerItem(page, "gone").click({ modifiers: ["ControlOrMeta"] });
    await expect(editorTitle(page)).toHaveText("gone");
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/d/gone-`));
    const goneAddress = page.url();
    await closeSidebarOverlay(page);
    await tab("gone").click({ button: "middle" });
    await expect(tabs).toHaveText(["Personal", "resources", "areas"]);
    await rm(nido.at("gone"), { recursive: true, force: true });
    await tab("resources").click({ button: "right" });
    await reopenItem.click();
    await expect(page).toHaveURL(goneAddress);
    await expect(page.getByText("This item was deleted from")).toBeVisible();
    await expect(tabs).toHaveText(["Personal", "resources", "areas"]);
  } finally {
    await rm(nido.at("gone"), { recursive: true, force: true });
  }
});

test(
  "shows the empty panel after the last tab, and the tab used last at its address",
  layout,
  async ({ page, nido }) => {
    const tabList = page.getByRole("tablist", { name: "Open tabs" });
    const tabs = tabList.getByRole("tab");
    const emptyPanel = page.getByRole("heading", { name: "No open tabs" });
    // A top-level folder named "no-tabs", made before the page loads: a change made between the
    // page's first read and its change stream opening isn't seen (`useNestChanges`).
    await mkdir(nido.at("no-tabs"));
    try {
      await page.goto(nido.nestPath);
      await expect(tabs).toHaveText(["Personal"]);
      await tabList.getByRole("tab", { name: "Personal" }).focus();
      await page.keyboard.press("Delete");
      await expect(emptyPanel).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/no-tabs$`));
      await expect(tabs).toHaveCount(0);
      await page.reload();
      await expect(emptyPanel).toBeVisible();
      await expect(tabs).toHaveCount(0);

      // The folder is an item at its own address.
      await openSidebar(page);
      await explorerItem(page, "no-tabs").click();
      await expect(editorTitle(page)).toHaveText("no-tabs");
      await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/d/no-tabs-`));
      const folderAddress = page.url();
      await expect(tabs).toHaveText(["no-tabs"]);

      // With tabs open, the panel's address shows the tab used last, not the panel.
      await openSidebar(page);
      await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
      await expect(editorTitle(page)).toHaveText("resources");
      // On a narrow screen, the sidebar opens over the tabs row.
      await closeSidebarOverlay(page);
      await tabList.getByRole("tab", { name: "no-tabs" }).click();
      await expect(editorTitle(page)).toHaveText("no-tabs");
      await page.goto(`${nido.nestPath}/no-tabs`);
      await expect(editorTitle(page)).toHaveText("no-tabs");
      await expect(page).toHaveURL(folderAddress);
      await expect(tabs).toHaveText(["no-tabs", "resources"]);
      await expect(emptyPanel).toHaveCount(0);
    } finally {
      await rm(nido.at("no-tabs"), { recursive: true, force: true });
    }
  },
);

test("switches tabs from the keyboard, further back through the tabs used last while Alt is held", async ({
  page,
  nido,
}) => {
  const tabList = page.getByRole("tablist", { name: "Open tabs" });
  const tabs = tabList.getByRole("tab");
  const tab = (name: string) => tabList.getByRole("tab", { name, exact: true });
  await page.goto(nido.nestPath);
  await expect(tabs).toHaveText(["Personal"]);
  for (const name of ["resources", "areas"]) {
    await openSidebar(page);
    await explorerItem(page, name).click({ modifiers: ["ControlOrMeta"] });
    await expect(editorTitle(page)).toHaveText(name);
  }
  await closeSidebarOverlay(page);
  await tab("Personal").click();
  await expect(editorTitle(page)).toHaveText("Personal");

  // Used last: Personal, areas, then resources. Held, Alt goes on from areas to resources.
  await editorTitle(page).click();
  await page.keyboard.down("Alt");
  await page.keyboard.press("Period");
  await expect(editorTitle(page)).toHaveText("areas");
  await page.keyboard.press("Period");
  await expect(editorTitle(page)).toHaveText("resources");
  await page.keyboard.up("Alt");
  await expect(tab("resources")).toHaveAttribute("aria-selected", "true");
  await expect(tabs).toHaveText(["Personal", "resources", "areas"]);

  // Let go, resources is the tab used last: Alt+. goes back to Personal, Alt+, on to areas.
  await page.keyboard.press("Alt+Period");
  await expect(editorTitle(page)).toHaveText("Personal");
  await page.keyboard.press("Alt+Comma");
  await expect(editorTitle(page)).toHaveText("areas");

  // Each switch is one step back in history.
  await page.goBack();
  await expect(editorTitle(page)).toHaveText("Personal");
  await page.goBack();
  await expect(editorTitle(page)).toHaveText("resources");
  await page.goBack();
  await expect(editorTitle(page)).toHaveText("Personal");
});

test("keeps each window's tabs its own, and starts a new window from the window used last", async ({
  page,
  context,
  nido,
}) => {
  const tabsOf = (window: typeof page) =>
    window.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  const tabIn = (window: typeof page, name: string) =>
    window.getByRole("tablist", { name: "Open tabs" }).getByRole("tab", { name, exact: true });
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabsOf(page)).toHaveText(["Personal", "resources"]);

  const second = await context.newPage();
  await second.goto(nido.nestPath);
  await expect(tabsOf(second)).toHaveText(["Personal", "resources"]);
  await openSidebar(second);
  await explorerItem(second, "areas").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabsOf(second)).toHaveText(["Personal", "areas", "resources"]);
  await tabIn(second, "resources").click({ button: "middle" });
  await expect(tabsOf(second)).toHaveText(["Personal", "areas"]);

  // The second window was used last, and each window keeps its own tabs.
  await page.reload();
  await expect(tabsOf(page)).toHaveText(["Personal", "resources"]);
  await second.reload();
  await expect(tabsOf(second)).toHaveText(["Personal", "areas"]);
  await openSidebar(page);
  await explorerItem(page, "inbox").click({ modifiers: ["ControlOrMeta"] });
  await expect(tabsOf(page)).toHaveText(["Personal", "resources", "inbox"]);

  const third = await context.newPage();
  await third.goto(nido.nestPath);
  await expect(tabsOf(third)).toHaveText(["Personal", "resources", "inbox"]);
});

test("keeps the address on reload and follows back and forward", async ({ page, nido }) => {
  const tour = `${tourAddress(nido)}?mode=source`;
  await page.goto(tour);
  await closeSidebarOverlay(page);
  await expect(page.getByText("A paragraph with **bold**")).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(tour);
  await closeSidebarOverlay(page);
  await expect(page.getByText("A paragraph with **bold**")).toBeVisible();

  await openInExplorer(page, "resources");
  await expect(editorTitle(page)).toHaveText("resources");
  await page.goBack();
  await expect(page).toHaveURL(tour);
  await page.goForward();
  await expect(editorTitle(page)).toHaveText("resources");
});

test("shows each step of Back and Forward in its own tab, and brings a closed tab back for its steps", async ({
  page,
  nido,
}) => {
  const tabList = page.getByRole("tablist", { name: "Open tabs" });
  const tabs = tabList.getByRole("tab");
  const tab = (name: string) => tabList.getByRole("tab", { name, exact: true });
  const closeButton = (name: string) => tab(name).locator("xpath=following-sibling::button");
  await page.goto(nido.nestPath);
  await expect(tabs).toHaveText(["Personal"]);
  await openSidebar(page);
  await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
  await expect(editorTitle(page)).toHaveText("resources");
  await openSidebar(page);
  await explorerItem(page, "areas").click();
  await expect(tabs).toHaveText(["Personal", "areas"]);
  await closeSidebarOverlay(page);
  await closeButton("areas").click();
  await expect(tabs).toHaveText(["Personal"]);

  // The closed tab's steps stay its own across a reload: Back brings it back at its place, from
  // the closed tabs, instead of showing resources in Personal's tab.
  await page.reload();
  await expect(tabs).toHaveText(["Personal"]);
  await page.goBack();
  await expect(editorTitle(page)).toHaveText("resources");
  await expect(tabs).toHaveText(["Personal", "resources"]);
  await expect(tab("resources")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("status").filter({ hasText: "Reopened “resources”" })).toBeAttached();
  await tab("resources").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Reopen closed tab" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("Escape");

  await page.goBack();
  await expect(editorTitle(page)).toHaveText("Personal");
  await expect(tabs).toHaveText(["Personal", "resources"]);
  await page.goForward();
  await expect(editorTitle(page)).toHaveText("resources");
  await page.goForward();
  await expect(editorTitle(page)).toHaveText("Personal");
  await expect(tabs).toHaveText(["Personal", "resources"]);
});

test("jumps to a heading from a link in the Page", layout, async ({ page, nido }) => {
  // Short enough that the Page scrolls.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await page.goto(tourAddress(nido));
  await closeSidebarOverlay(page);
  await page.getByRole("link", { name: "the goals" }).click();
  await expect(page.getByRole("heading", { name: "Goals" })).toBeInViewport();
  expect(await editorScroll(page)).toBeGreaterThan(0);
});

test("shows a tab again at the block it was scrolled to", async ({ page, nido }) => {
  await writeFile(nido.at("inbox", "long-read.md"), `# Long read\n\n${largePageBody(400)}\n`);
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "long-read.md");
  const section = page.getByRole("heading", { name: "Section 250", exact: true });
  // How far the section is below the top of the page; blocks far from the screen aren't drawn,
  // so the same scroll would land elsewhere once the page is drawn again.
  const offset = () =>
    section.evaluate((heading) => {
      const scroller = heading.closest(".overflow-y-auto")!;
      return heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    });
  await section.evaluate((heading) => {
    heading.scrollIntoView({ block: "start" });
    heading.closest(".overflow-y-auto")!.scrollBy(0, -100);
  });
  await expect.poll(offset).toBeGreaterThan(50);
  const left = await offset();

  // Another tab, then back.
  await openSidebar(page);
  await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
  await closeSidebarOverlay(page);
  await expect(editorTitle(page)).toHaveText("resources");
  await tabs.first().click();
  await expect(section).toBeInViewport();
  await expect.poll(async () => Math.abs((await offset()) - left)).toBeLessThan(2);
});

test("shows a Page opened at a heading again where it was scrolled, not at the heading", async ({
  page,
  nido,
}) => {
  await writeFile(nido.at("inbox", "long-jump.md"), `# Long jump\n\n${largePageBody(200)}\n`);
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "long-jump.md");
  await expect(breadcrumbItem(page)).toHaveText("long-jump.md");
  // Its own address, once it has an ID: the name shows before, at `open?path=`.
  await expect(page).toHaveURL(/\/p\/long-jump-md-[0-9a-f]+$/);
  await page.goto(`${page.url()}#section-100`);
  await closeSidebarOverlay(page);
  const heading = page.getByRole("heading", { name: "Section 100", exact: true });
  // How far the heading is above the window's top.
  const above = async () => -(await heading.boundingBox())!.y;
  await expect.poll(() => editorScroll(page)).toBeGreaterThan(0);
  await expect.poll(above).toBeLessThan(200);
  await editorScroller(page).evaluate((scroller) => scroller.scrollBy(0, 2000));
  await expect.poll(above).toBeGreaterThan(1500);

  // Another tab, then back: the Page doesn't jump to the heading again.
  await openSidebar(page);
  await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
  await closeSidebarOverlay(page);
  await expect(editorTitle(page)).toHaveText("resources");
  await tabs.first().click();
  await expect(breadcrumbItem(page)).toHaveText("long-jump.md");
  // The page follows its place for a moment as its blocks are drawn.
  await page.waitForTimeout(1500);
  expect(await above()).toBeGreaterThan(1500);
});

test(
  "shares line wrapping across files and finds text in Source mode",
  layout,
  async ({ page, nido }) => {
    const folder = "wrap-journey";
    await mkdir(nido.at(folder), { recursive: true });
    const names = Array.from({ length: 80 }, (_, index) => `"name-${index}"`).join(", ");
    await writeFile(nido.at(folder, "one.ts"), `export const one = [${names}];\n`);
    await writeFile(nido.at(folder, "two.ts"), `export const two = [${names}];\n`);
    const source = page.getByLabel("Source viewer");
    const open = async (name: string) => {
      await page.goto(`${nido.nestPath}/open?path=${folder}%2F${name}.ts&mode=source`);
      await expect(source).toContainText(`export const ${name}`);
    };
    const scrollsSideways = () =>
      page.locator(".cm-scroller").evaluate((view) => view.scrollWidth > view.clientWidth);
    try {
      await open("one");
      expect(await scrollsSideways()).toBe(false);
      // Tapping the text can focus it without opening the phone keyboard.
      await source.click();
      await expect(source).toBeFocused();
      await expect(source).toHaveAttribute("contenteditable", "false");

      await page.keyboard.press("Alt+KeyZ");
      await expect.poll(scrollsSideways).toBe(true);
      await open("two");
      await expect.poll(scrollsSideways).toBe(true);
      await page.getByRole("button", { name: "More actions" }).last().click();
      const wrapLines = page.getByRole("menuitemcheckbox", { name: /^Wrap lines/ });
      await expect(wrapLines).toHaveAttribute("aria-checked", "false");
      await wrapLines.click();
      await expect.poll(scrollsSideways).toBe(false);

      // Only phones offer Search in More actions.
      const field = page.getByRole("textbox", { name: "Search text" });
      const find = page.getByRole("menuitem", { name: "Search", exact: true });
      await page.getByRole("button", { name: "More actions" }).last().click();
      await expect(wrapLines).toBeVisible();
      const phone = page.viewportSize()!.width < 640;
      if (phone) {
        await find.click();
      } else {
        await expect(find).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(wrapLines).toBeHidden();
        await page.keyboard.press("ControlOrMeta+KeyF");
      }
      await expect(field).toBeFocused();
      await field.fill("name-7");
      const search = page.getByRole("search");
      await expect(search).toContainText("1/11");
      await page.keyboard.press("Enter");
      await expect(search).toContainText("2/11");
      await page.keyboard.press("Escape");
      await expect(search).toBeHidden();
    } finally {
      await page.request.patch(`${nido.webUrl}/v1/settings`, {
        data: { unset: ["source.wrapLongLines"] },
      });
      await rm(nido.at(folder), { recursive: true, force: true });
    }
  },
);

test("shows a tab's Source again with the same lines and selection", async ({ page, nido }) => {
  await writeFile(nido.at("inbox", "long-source.md"), `# Long source\n\n${largePageBody(400)}\n`);
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "long-source.md");
  await pickMode(page, "Source");
  const source = page.getByLabel("Source viewer");
  // Find the first visible line, including a partly scrolled line.
  const topLine = () =>
    page.locator(".nido-source-viewer").evaluate((view) => {
      const { top } = view.getBoundingClientRect();
      const numbers = [...view.querySelectorAll(".cm-lineNumbers .cm-gutterElement")];
      return (
        numbers.find((number) => {
          const box = number.getBoundingClientRect();
          return box.height > 0 && box.bottom > top + 1;
        })?.textContent ?? ""
      );
    });
  await expect(source).toContainText("# Long source");
  const first = await topLine();
  await source.hover();
  await page.mouse.wheel(0, 3000);
  await expect.poll(topLine).not.toBe(first);
  await source.getByText("Quote", { exact: false }).last().dblclick();
  const selection = page.locator(".nido-source-viewer .cm-selectionBackground");
  await expect(selection).not.toHaveCount(0);
  const top = await topLine();

  // Another tab, then back.
  await openSidebar(page);
  await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
  await closeSidebarOverlay(page);
  await expect(editorTitle(page)).toHaveText("resources");
  await tabs.first().click();
  await expect(source).toBeVisible();
  await expect.poll(topLine).toBe(top);
  await expect(selection).not.toHaveCount(0);

  // Switching tabs closes search. Check that the same line returns at the same height.
  await source.focus();
  await page.keyboard.press("ControlOrMeta+KeyF");
  await expect(page.getByRole("search")).toBeVisible();
  const { number, height } = await page.locator(".nido-source-viewer").evaluate((view) => {
    const { top } = view.getBoundingClientRect();
    const shown = [...view.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find(
      (line) => line.getBoundingClientRect().top > top + 100,
    )!;
    return { number: shown.textContent, height: shown.getBoundingClientRect().top };
  });
  await tabs.nth(1).click();
  await expect(editorTitle(page)).toHaveText("resources");
  await tabs.first().click();
  await expect(source).toBeVisible();
  await expect(page.getByRole("search")).toHaveCount(0);
  await expect
    .poll(() =>
      page.locator(".nido-source-viewer").evaluate(
        (view, was) => {
          const line = [...view.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find(
            (one) => one.textContent === was.number,
          );
          return line ? Math.abs(line.getBoundingClientRect().top - was.height) : Infinity;
        },
        { number, height },
      ),
    )
    .toBeLessThan(2);
});
