import { mkdir, rm, writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { largePageBody } from "@nido/core/testing";
import {
  closeSidebarOverlay,
  expandInExplorer,
  explorerItem,
  openInExplorer,
  openSidebar,
  pressAndHold,
  sidebarOverlays,
} from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

const mainTabs = (page: Page) =>
  page.getByRole("tablist", { name: "Open tabs", exact: true }).getByRole("tab");

/** The right panel: beside the page, or over it in a narrow window. */
const rightPanel = (page: Page) =>
  sidebarOverlays(page)
    ? page.getByRole("dialog", { name: "Right panel" })
    : page.getByRole("complementary", { name: "Right panel" });

/** The right panel's own tab row, while it shows a tab it holds. */
const heldTabs = (page: Page) =>
  rightPanel(page).getByRole("tablist", { name: "Open tabs in the right panel" }).getByRole("tab");

/** The right panel's activity bar: its views, then the tabs it holds. */
const rightBar = (page: Page) =>
  rightPanel(page).getByRole("tablist", { name: "Right panel views" });

/**
 * Opens a folder from the breadcrumb of a panel: its crumb when the path shows whole, or its item
 * under "Show path" when the folders are folded. Which one depends on the panel's width and the
 * names in the path.
 */
async function openCrumb(within: Locator, name: string) {
  const crumbs = within.getByRole("navigation", { name: "Breadcrumb" });
  const crumb = crumbs.getByRole("link", { name, exact: true });
  const fold = crumbs.getByRole("button", { name: "Show path" });
  await expect(crumb.or(fold).first()).toBeVisible();
  if (await crumb.isVisible()) {
    await crumb.click();
    return;
  }
  await fold.click();
  await within.page().getByRole("menuitem", { name, exact: true }).click();
}

/** The left panel: beside the page, or over it in a narrow window. */
const leftPanel = (page: Page) =>
  sidebarOverlays(page)
    ? page.getByRole("dialog", { name: "Left panel" })
    : page.getByRole("complementary", { name: "Left panel" });

/** The tab shown among `tabs`: its menu, from a right-click, acts on the tab shown. */
const shownTab = (tabs: Locator) => tabs.and(tabs.page().locator('[aria-selected="true"]'));

/** The left panel's own tab row, while it shows a tab it holds. */
const leftHeldTabs = (page: Page) =>
  leftPanel(page).getByRole("tablist", { name: "Open tabs in the left panel" }).getByRole("tab");

/** The left panel's activity bar: its views, then the tabs it holds. */
const leftBar = (page: Page) => leftPanel(page).getByRole("tablist", { name: "Left panel views" });

/** Opens `name` from the resources folder in a new tab after the one shown. */
async function openResourceInNewTab(page: Page, name: string) {
  await expandInExplorer(page, "resources");
  await explorerItem(page, name).click({ modifiers: ["ControlOrMeta"] });
  await closeSidebarOverlay(page);
}

/** Picks `panel` from "Move to…" in the menu `opener` opens, with a click or a right-click. */
async function moveTo(page: Page, opener: Locator, panel: string, button?: "right") {
  await opener.click(button ? { button } : undefined);
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await page.getByRole("menuitemcheckbox", { name: panel }).click();
}

test(
  "moves a tab to the right panel and back from its menus, keeps it there after a reload, and has no Move to on a phone",
  layout,
  async ({ page, nido }) => {
    // It moves a tab back and forth and reloads, which takes a while at every size.
    test.setTimeout(90_000);
    await page.goto(nido.nestPath);
    await expect(mainTabs(page)).toHaveText(["Personal"]);
    await openResourceInNewTab(page, "syntax-tour");
    await expect(mainTabs(page)).toHaveText(["Personal", "Syntax Tour"]);
    const tourHeading = (within: Locator) =>
      within.getByRole("heading", { name: "Syntax Tour", exact: true });

    if ((page.viewportSize()?.width ?? 0) < 640) {
      // On a phone, a press and hold opens the tab's menu.
      await pressAndHold(page, shownTab(mainTabs(page)));
      // The menu fits on neither side of the finger, so it opens below it, all in view.
      const menu = page.getByRole("menu", { name: "Actions for Syntax Tour tab" });
      await expect
        .poll(async () => {
          const box = (await menu.boundingBox())!;
          return box.x >= 0 && box.x + box.width <= page.viewportSize()!.width + 1;
        })
        .toBe(true);
      await expect(page.getByRole("menuitem", { name: "Close tab", exact: true })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Move to…" })).toHaveCount(0);
      return;
    }

    // "Move to…" checks the panel the tab is in.
    await shownTab(mainTabs(page)).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to…" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Main panel" })).toBeChecked();
    await expect(page.getByRole("menuitemcheckbox", { name: "Right panel" })).not.toBeChecked();
    await page.getByRole("menuitemcheckbox", { name: "Right panel" }).click();

    // It shows in the right panel, with its own tab row; the main panel shows the tab used before.
    const panel = rightPanel(page);
    await expect(tourHeading(panel)).toBeVisible();
    await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);
    await expect(rightBar(page).getByRole("tab", { name: "Syntax Tour" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    if (sidebarOverlays(page)) {
      // Over the page, the panel already fills most of it: no Maximize.
      await expect(panel.getByRole("button", { name: "Maximize" })).toHaveCount(0);
      // Closed and opened again, it shows the tab, after a reload too.
      await panel.getByRole("button", { name: "Close right panel" }).click();
      await expect(mainTabs(page)).toHaveText(["Personal"]);
      await page.reload();
      await page.getByRole("button", { name: "Open right panel" }).click();
    } else {
      await expect(mainTabs(page)).toHaveText(["Personal"]);
      await expect(mainTabs(page).first()).toHaveAttribute("aria-selected", "true");
      // Its Maximize is in the page's own row, just before More actions, not in its tab row.
      const maximize = panel.getByRole("button", { name: "Maximize" });
      await expect(
        heldTabs(page).locator("xpath=ancestor::header").getByRole("button", { name: "Maximize" }),
      ).toHaveCount(0);
      await expect(maximize.locator("xpath=following::button[1]")).toHaveAttribute(
        "aria-label",
        "More actions",
      );
      await maximize.click();
      await expect(page.locator("#workspace-tabpanel")).toBeHidden();
      await maximize.click();
      await expect(page.locator("#workspace-tabpanel")).toBeVisible();
      await page.reload();
    }
    await expect(tourHeading(rightPanel(page))).toBeVisible();

    // Back from the tab's menu on its icon; over the page, the right panel closes to show it.
    await moveTo(
      page,
      rightBar(page).getByRole("tab", { name: "Syntax Tour" }),
      "Main panel",
      "right",
    );
    await expect(mainTabs(page)).toHaveText(["Personal", "Syntax Tour"]);
    await expect(mainTabs(page).last()).toHaveAttribute("aria-selected", "true");
    // Focus goes with it, once the right panel over the page has closed.
    await expect(mainTabs(page).last()).toBeFocused();
    await expect(tourHeading(page.locator("#workspace-tabpanel"))).toBeVisible();
    if (sidebarOverlays(page)) {
      await expect(rightPanel(page)).toBeHidden();
      await page.getByRole("button", { name: "Open right panel" }).click();
    }
    await expect(rightBar(page).getByRole("tab", { name: "Syntax Tour" })).toHaveCount(0);
  },
);

test("moves the main panel's last tab with the keys, which leaves its empty panel, and back", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await expect(mainTabs(page)).toHaveText(["Personal"]);
  // Shift+F10 opens the menu of the tab with focus.
  const keysMove = async (tab: Locator, panel: "Main panel" | "Right panel") => {
    await tab.focus();
    await page.keyboard.press("Shift+F10");
    await page.keyboard.type("M");
    await expect(page.getByRole("menuitem", { name: "Move to…" })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    // The panels are in their order on screen: Left, Main, Right.
    await expect(page.getByRole("menuitemcheckbox", { name: "Left panel" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    if (panel === "Right panel") await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  };

  await keysMove(shownTab(mainTabs(page)), "Right panel");
  await expect(page.getByRole("heading", { name: "No open tabs" })).toBeVisible();
  await expect(mainTabs(page)).toHaveCount(0);
  await expect(heldTabs(page)).toHaveText(["Personal"]);
  // Focus is on the moved tab in its new row, and stays there as the menu closes.
  await expect(heldTabs(page)).toBeFocused();
  await page.waitForTimeout(500);
  await expect(heldTabs(page)).toBeFocused();

  await keysMove(shownTab(heldTabs(page)), "Main panel");
  await expect(mainTabs(page)).toHaveText(["Personal"]);
  await expect(page.getByRole("heading", { name: "No open tabs" })).toBeHidden();
  await expect(rightBar(page).getByRole("tab", { name: "Personal" })).toHaveCount(0);
  await expect(mainTabs(page)).toBeFocused();
});

test("keeps a moved tab's scroll and mode, and goes Back and Forward in the right panel only", async ({
  page,
  nido,
}) => {
  await writeFile(nido.at("inbox", "long-read.md"), `# Long read\n\n${largePageBody(400)}\n`);
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "long-read.md");
  const section = (within: Locator) =>
    within.getByRole("heading", { name: "Section 250", exact: true });
  // How far the section is below the top of what scrolls.
  const offset = (within: Locator) =>
    section(within).evaluate((heading) => {
      const scroller = heading.closest(".overflow-y-auto")!;
      return heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    });
  const main = page.locator("#workspace-tabpanel");
  await section(main).evaluate((heading) => {
    heading.scrollIntoView({ block: "start" });
    heading.closest(".overflow-y-auto")!.scrollBy(0, -100);
  });
  await expect.poll(() => offset(main)).toBeGreaterThan(50);
  const left = await offset(main);
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  const panel = rightPanel(page);
  // It was the main panel's only tab.
  await expect(page.getByRole("heading", { name: "No open tabs" })).toBeVisible();
  const mainAddress = page.url();
  await expect(section(panel)).toBeInViewport();
  await expect.poll(async () => Math.abs((await offset(panel)) - left)).toBeLessThan(2);

  // A link followed there moves only the right panel, and its Back and Forward too.
  await openCrumb(panel, "inbox");
  await expect(heldTabs(page)).toHaveText(["inbox"]);
  await expect(section(panel)).toHaveCount(0);
  await panel.getByRole("button", { name: "Go back" }).click();
  await expect(heldTabs(page)).toHaveText(["long-read.md"]);
  await panel.getByRole("button", { name: "Go forward" }).click();
  await expect(heldTabs(page)).toHaveText(["inbox"]);
  await panel.getByRole("button", { name: "Go back" }).click();
  await expect(heldTabs(page)).toHaveText(["long-read.md"]);
  expect(page.url()).toBe(mainAddress);

  // Its mode, picked there, comes back with it.
  await panel.getByRole("combobox", { name: "Mode" }).click();
  await page.getByRole("option", { name: "Source", exact: true }).click();
  await expect(panel.getByText("# Long read")).toBeVisible();
  // Ctrl/Cmd+F searches the moved file only when its panel has focus.
  await main.focus();
  await page.keyboard.press("ControlOrMeta+KeyF");
  await expect(page.getByRole("search")).toHaveCount(0);
  await panel.getByLabel("Source viewer").focus();
  await page.keyboard.press("ControlOrMeta+KeyF");
  await expect(panel.getByRole("search")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("search")).toHaveCount(0);
  await moveTo(page, shownTab(heldTabs(page)), "Main panel", "right");
  await expect(main.getByText("# Long read")).toBeVisible();
  await expect(page).toHaveURL(/mode=source/);
});

test("closes and reopens a moved tab there, shows Details with it behind its icon, and shows it there when opened", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await openResourceInNewTab(page, "syntax-tour");
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  const panel = rightPanel(page);
  const bar = rightBar(page);
  const held = bar.getByRole("tab", { name: "Syntax Tour" });
  const detailsOf = (name: string) => panel.getByRole("heading", { name, exact: true });
  await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);

  // Details shows that tab's details; the tab waits behind its icon.
  await bar.getByRole("tab", { name: "Details" }).click();
  await expect(detailsOf("syntax-tour")).toBeVisible();
  await expect(heldTabs(page)).toHaveCount(0);
  await expect(held).toHaveAttribute("aria-selected", "false");
  await held.click();
  await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);

  // Details follows the main panel again once another of its tabs shows.
  await bar.getByRole("tab", { name: "Details" }).click();
  await expect(detailsOf("syntax-tour")).toBeVisible();
  await openInExplorer(page, "areas");
  await expect(detailsOf("areas")).toBeVisible();

  // Opened again from the Explorer, it shows in the right panel, not twice.
  await openInExplorer(page, "resources", "syntax-tour");
  await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);
  await expect(mainTabs(page)).toHaveText(["areas"]);

  // Closed, it goes from the bar; reopened, it comes back there.
  await heldTabs(page).locator("xpath=following-sibling::button").first().click();
  await expect(held).toHaveCount(0);
  await expect(detailsOf("areas")).toBeVisible();
  await shownTab(mainTabs(page)).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Reopen closed tab" }).click();
  await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);
  await expect(held).toHaveAttribute("aria-selected", "true");
  await expect(mainTabs(page)).toHaveText(["areas"]);
});

test("never draws an item in both panels: a link in the right panel to a main tab's item, or Back in the main panel to a held one", async ({
  page,
  nido,
}) => {
  // It opens, moves and reloads, and goes Back twice, which takes a while.
  test.setTimeout(120_000);
  const main = page.locator("#workspace-tabpanel");
  const panel = rightPanel(page);
  const tourHeading = (within: Locator) =>
    within.getByRole("heading", { name: "Syntax Tour", exact: true });
  const resourcesHeading = (within: Locator) =>
    within.getByRole("heading", { name: "resources", exact: true });

  // A folder with no ID yet, which the breadcrumb links to by its path.
  await mkdir(nido.at("one-copy"));
  await writeFile(nido.at("one-copy", "notes.md"), "# Notes\n");

  // The main panel shows the folder; the right panel holds a Page from inside it.
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources");
  await openResourceInNewTab(page, "syntax-tour");
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  await expect(mainTabs(page)).toHaveText(["resources"]);
  await expect(tourHeading(panel)).toBeVisible();

  // Its folder, picked in the right panel, shows in the main panel's tab, and the right panel's
  // tab stays on the Page.
  await openCrumb(panel, "resources");
  await expect(mainTabs(page)).toHaveText(["resources"]);
  await expect(mainTabs(page)).toHaveAttribute("aria-selected", "true");
  await expect(resourcesHeading(main)).toBeVisible();
  await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);
  await expect(tourHeading(panel)).toBeVisible();
  await expect(resourcesHeading(panel)).toHaveCount(0);
  await page.reload();
  await expect(mainTabs(page)).toHaveText(["resources"]);
  await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);

  // A main tab that showed the Page before it moved: Back to those steps shows it in the right
  // panel only, and the main panel stays on its own tab.
  await openInExplorer(page, "resources", "syntax-tour");
  await moveTo(page, heldTabs(page), "Main panel", "right");
  await expect(mainTabs(page)).toHaveText(["resources", "Syntax Tour"]);
  await openInExplorer(page, "areas");
  await expect(mainTabs(page)).toHaveText(["resources", "areas"]);
  await openResourceInNewTab(page, "syntax-tour");
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  await expect(mainTabs(page)).toHaveText(["resources", "areas"]);
  for (let step = 0; step < 2; step++) {
    await page.goBack();
    await expect(heldTabs(page)).toHaveText(["Syntax Tour"]);
    await expect(tourHeading(panel)).toBeVisible();
    await expect(mainTabs(page)).toHaveText(["resources", "areas"]);
    await expect(main.getByRole("heading", { name: "areas", exact: true })).toBeVisible();
    await expect(tourHeading(main)).toHaveCount(0);
  }

  // The same through a folder's path, which moves on to the folder's address, and the page keeps
  // answering.
  await openInExplorer(page, "one-copy");
  await expandInExplorer(page, "one-copy");
  await explorerItem(page, "notes.md").click({ modifiers: ["ControlOrMeta"] });
  await closeSidebarOverlay(page);
  await moveTo(page, mainTabs(page).nth(2), "Right panel", "right");
  await expect(mainTabs(page)).toHaveText(["resources", "one-copy"]);
  const notesHeading = panel.getByRole("heading", { name: "Notes", exact: true });
  await expect(notesHeading).toBeVisible();
  await openCrumb(panel, "one-copy");
  await expect(mainTabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(main.getByRole("heading", { name: "one-copy", exact: true })).toBeVisible();
  await expect(heldTabs(page)).toHaveText(["notes.md", "Syntax Tour"]);
  await expect(notesHeading).toBeVisible();
  // The right panel didn't move, so it has no step to go Back to, and Forward to the folder shows
  // it in the main panel again.
  const back = panel.getByRole("button", { name: "Go back" });
  await expect(back).toBeDisabled();
  await panel.getByRole("button", { name: "Go forward" }).click();
  await expect(mainTabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(notesHeading).toBeVisible();
  await expect(back).toBeDisabled();
  await page.reload();
  await expect(mainTabs(page)).toHaveText(["resources", "one-copy"]);
  await expect(notesHeading).toBeVisible();
});

test("never draws an item in both panels when the right panel reaches it in another mode", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("one-mode"));
  await writeFile(nido.at("one-mode", "alpha.md"), "# Alpha\n\n[Beta](beta.md)\n");
  await writeFile(nido.at("one-mode", "beta.md"), "# Beta\n");
  const main = page.locator("#workspace-tabpanel");
  const panel = rightPanel(page);
  const back = panel.getByRole("button", { name: "Go back" });

  // Click Beta to follow the link in Alpha's tab. A right-click would open the link popup.
  // Switch Beta to Source and go back to Alpha so Forward can return to Beta in Source.
  await page.goto(nido.nestPath);
  await openInExplorer(page, "one-mode", "alpha.md");
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  await panel.getByRole("link", { name: "Beta" }).click();
  await expect(heldTabs(page)).toHaveText(["beta.md"]);
  await panel.getByRole("combobox", { name: "Mode" }).click();
  await page.getByRole("option", { name: "Source", exact: true }).click();
  await expect(panel.getByText("# Beta")).toBeVisible();
  await back.click();
  await expect(heldTabs(page)).toHaveText(["alpha.md"]);

  // Once the main panel shows Beta, Forward to it shows it there, and the right panel stays on
  // Alpha, after a reload too.
  await openInExplorer(page, "one-mode", "beta.md");
  await expect(mainTabs(page)).toHaveText(["beta.md"]);
  await panel.getByRole("button", { name: "Go forward" }).click();
  await expect(main.getByRole("heading", { name: "Beta", exact: true })).toBeVisible();
  await expect(heldTabs(page)).toHaveText(["alpha.md"]);
  await expect(panel.getByRole("heading", { name: "Alpha", exact: true })).toBeVisible();
  await expect(panel.getByText("# Beta")).toHaveCount(0);
  await expect(back).toBeDisabled();
  await page.reload();
  await expect(heldTabs(page)).toHaveText(["alpha.md"]);
  await expect(panel.getByRole("heading", { name: "Alpha", exact: true })).toBeVisible();
});

test("moves a tab to the left panel, then to the right one and back, with a tab in each side panel at once", async ({
  page,
  nido,
}) => {
  // It moves tabs around, closes, reopens and reloads, which takes a while.
  test.setTimeout(120_000);
  const left = leftPanel(page);
  const tourHeading = left.getByRole("heading", { name: "Syntax Tour", exact: true });
  const held = leftBar(page).getByRole("tab", { name: "Syntax Tour" });
  await page.goto(nido.nestPath);
  await openResourceInNewTab(page, "syntax-tour");
  await openResourceInNewTab(page, "manual-page");
  await expect(mainTabs(page)).toHaveText(["Personal", "Syntax Tour", "Manual Page"]);
  const explorerSearch = left.getByRole("textbox", { name: "Search files" });
  const pagesSearch = left.getByRole("textbox", { name: "Search pages" });
  await explorerSearch.fill("syn");

  // It shows in the left panel, with the main panel's tab row in place of the Nest picker and
  // Search, and an icon under the views.
  await moveTo(page, mainTabs(page).nth(1), "Left panel", "right");
  await expect(tourHeading).toBeVisible();
  await expect(leftHeldTabs(page)).toHaveText(["Syntax Tour"]);
  await expect(held).toHaveAttribute("aria-selected", "true");
  await expect(left.getByRole("button", { name: /^Choose Nest/ })).toHaveCount(0);
  await expect(left.getByRole("button", { name: "Search" })).toHaveCount(0);
  await expect(mainTabs(page)).toHaveText(["Personal", "Manual Page"]);

  // A tab in each side panel at once.
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  await expect(heldTabs(page)).toHaveText(["Manual Page"]);
  await expect(leftHeldTabs(page)).toHaveText(["Syntax Tour"]);
  await expect(mainTabs(page)).toHaveText(["Personal"]);

  // Picking a view only brings its list back: the main panel stays on its tab. The list works
  // beside the held tab, which waits behind its icon.
  await leftBar(page).getByRole("tab", { name: "Pages" }).click();
  await expect(pagesSearch).toBeVisible();
  await expect(left.getByRole("button", { name: /^Choose Nest/ })).toBeVisible();
  await expect(held).toHaveAttribute("aria-selected", "false");
  // Each list keeps its filter while the held tab shows in its place.
  await pagesSearch.fill("man");
  await held.click();
  await expect(tourHeading).toBeVisible();
  await leftBar(page).getByRole("tab", { name: "Pages" }).click();
  await expect(pagesSearch).toHaveValue("man");
  await leftBar(page).getByRole("tab", { name: "Explorer" }).click();
  await expect(explorerSearch).toHaveValue("syn");
  await explorerSearch.fill("");
  await expect(mainTabs(page)).toHaveText(["Personal"]);
  await expect(
    page.locator("#workspace-tabpanel").getByRole("heading", { name: "Personal" }),
  ).toBeVisible();
  await expandInExplorer(page, "areas");
  await expect(leftHeldTabs(page)).toHaveCount(0);

  // Closed, the panel goes back to the view it showed last; reopened, the tab is back there, and
  // after a reload too.
  await held.click();
  await leftBar(page).getByRole("tab", { name: "Pages" }).click();
  await held.click();
  await expect(tourHeading).toBeVisible();
  await shownTab(leftHeldTabs(page)).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close tab", exact: true }).click();
  await expect(held).toHaveCount(0);
  await expect(leftBar(page).getByRole("tab", { name: "Pages" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await left.getByRole("button", { name: /^Choose Nest/ }).focus();
  await page.keyboard.press("Alt+Shift+T");
  await expect(tourHeading).toBeVisible();
  await page.reload();
  await expect(leftHeldTabs(page)).toHaveText(["Syntax Tour"]);
  await expect(tourHeading).toBeVisible();

  // Moving the tab to the right restores Pages on the left. Then move the tab back to the main panel.
  await leftBar(page).getByRole("tab", { name: "Pages" }).click();
  await held.click();
  await moveTo(page, shownTab(leftHeldTabs(page)), "Right panel", "right");
  await expect(heldTabs(page)).toHaveText(["Syntax Tour", "Manual Page"]);
  await expect(held).toHaveCount(0);
  await expect(leftBar(page).getByRole("tab", { name: "Pages" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await moveTo(
    page,
    rightBar(page).getByRole("tab", { name: "Syntax Tour" }),
    "Main panel",
    "right",
  );
  await expect(mainTabs(page)).toHaveText(["Personal", "Syntax Tour"]);
  await expect(
    page.locator("#workspace-tabpanel").getByRole("heading", { name: "Syntax Tour", exact: true }),
  ).toBeVisible();
});

/** Opens the left panel on its Explorer, which a tab it holds may be showing in place of. */
async function showExplorer(page: Page) {
  await openSidebar(page);
  const explorer = leftBar(page).getByRole("tab", { name: "Explorer" });
  if ((await explorer.getAttribute("aria-selected")) !== "true") await explorer.click();
  await expect(leftPanel(page).getByRole("navigation", { name: "Explorer" })).toBeVisible();
}

test(
  "opens a new tab in the main panel from a tab in either side panel, and a panel over the page closes for it",
  layout,
  async ({ page, nido }) => {
    if ((page.viewportSize()?.width ?? 0) < 640) return;
    test.setTimeout(90_000);
    await mkdir(nido.at("new-tab-from-side"));
    for (const side of ["left", "right"] as const) {
      await writeFile(
        nido.at("new-tab-from-side", `${side}-source.md`),
        `# ${side} source\n\n[${side} target](${side}-target.md)\n`,
      );
      await writeFile(nido.at("new-tab-from-side", `${side}-target.md`), `# ${side} target\n`);
    }
    await page.goto(nido.nestPath);
    const main = page.locator("#workspace-tabpanel");

    for (const side of ["left", "right"] as const) {
      const panel = side === "left" ? leftPanel(page) : rightPanel(page);
      await showExplorer(page);
      await openInExplorer(page, "new-tab-from-side", `${side}-source.md`);
      await moveTo(
        page,
        shownTab(mainTabs(page)),
        side === "left" ? "Left panel" : "Right panel",
        "right",
      );
      await expect(panel.getByRole("heading", { name: `${side} source` })).toBeVisible();

      // Ctrl+click opens the link in a new tab in the main panel; the held tab stays as it is.
      await panel
        .getByRole("link", { name: `${side} target` })
        .click({ modifiers: ["ControlOrMeta"] });
      await expect(mainTabs(page).last()).toHaveText(`${side}-target.md`);
      await expect(main.getByRole("heading", { name: `${side} target` })).toBeVisible();
      if (sidebarOverlays(page)) {
        // Over the page, the panel closes, so the page that opened shows.
        await expect(panel).toBeHidden();
      } else {
        await expect(panel.getByRole("heading", { name: `${side} source` })).toBeVisible();
      }
    }
  },
);

test("shows the details View details picks from a tab in any panel, until the main panel shows another tab", async ({
  page,
  nido,
}) => {
  const right = rightPanel(page);
  const detailsOf = (name: string) => right.getByRole("heading", { name, exact: true });
  const viewDetails = async (within: Locator) => {
    await within.getByRole("button", { name: "More actions" }).first().click();
    await page.getByRole("menuitem", { name: "View details" }).click();
  };
  await page.goto(nido.nestPath);
  await openResourceInNewTab(page, "syntax-tour");
  await openResourceInNewTab(page, "manual-page");
  await moveTo(page, mainTabs(page).nth(1), "Left panel", "right");
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  await expect(mainTabs(page)).toHaveText(["Personal"]);
  await expect(heldTabs(page)).toHaveText(["Manual Page"]);

  // From the left panel's tab: Details shows it in place of the right panel's tab.
  await viewDetails(leftPanel(page));
  await expect(detailsOf("syntax-tour")).toBeVisible();
  await expect(heldTabs(page)).toHaveCount(0);

  // From the right panel's tab, picked again on its bar.
  await rightBar(page).getByRole("tab", { name: "Manual Page" }).click();
  await viewDetails(right);
  await expect(detailsOf("manual-page")).toBeVisible();
  await expect(heldTabs(page)).toHaveCount(0);

  // Details follows the main panel again once another of its tabs shows.
  await showExplorer(page);
  await openInExplorer(page, "areas");
  await expect(detailsOf("areas")).toBeVisible();
});

test("opens the left panel on a phone on what it showed last: a tab it holds, or its list", async ({
  page,
  nido,
}) => {
  const tourHeading = (within: Locator) =>
    within.getByRole("heading", { name: "Syntax Tour", exact: true });
  await page.goto(nido.nestPath);
  await openResourceInNewTab(page, "syntax-tour");
  await moveTo(page, shownTab(mainTabs(page)), "Left panel", "right");
  await expect(tourHeading(leftPanel(page))).toBeVisible();

  // The tab moved here in a wide window; on a phone the panel opens over the page, on that tab.
  await page.setViewportSize({ width: 390, height: 844 });
  const overlay = page.getByRole("dialog", { name: "Left panel" });
  await page.getByRole("button", { name: "Open left panel" }).click();
  await expect(tourHeading(overlay)).toBeVisible();
  await expect(overlay.getByRole("tablist", { name: "Open tabs in the left panel" })).toBeVisible();

  // Its list, picked there, is what it opens on next.
  await overlay
    .getByRole("tablist", { name: "Left panel views" })
    .getByRole("tab", { name: "Explorer" })
    .click();
  await expect(overlay.getByRole("navigation", { name: "Explorer" })).toBeVisible();
  await overlay.getByRole("button", { name: "Close left panel" }).click();
  await expect(overlay).toBeHidden();
  await page.getByRole("button", { name: "Open left panel" }).click();
  await expect(overlay.getByRole("navigation", { name: "Explorer" })).toBeVisible();
  await expect(tourHeading(overlay)).toHaveCount(0);
});

test("restores the layout after deleting a folder on disk in the maximized right panel", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("short-lived"), { recursive: true });
  await page.goto(nido.nestPath);
  await openInExplorer(page, "short-lived");
  await moveTo(page, shownTab(mainTabs(page)), "Right panel", "right");
  const panel = rightPanel(page);
  await expect(panel.getByRole("heading", { name: "short-lived" })).toBeVisible();
  await panel.getByRole("button", { name: "Maximize" }).click();
  await expect(page.locator("#workspace-tabpanel")).toBeHidden();

  await rm(nido.at("short-lived"), { recursive: true });
  await expect(panel.getByRole("heading", { name: "Not found" })).toBeVisible();
  await panel.getByRole("button", { name: "Maximize", pressed: true }).click();
  await expect(page.locator("#workspace-tabpanel")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Maximize" })).toHaveCount(0);
});
