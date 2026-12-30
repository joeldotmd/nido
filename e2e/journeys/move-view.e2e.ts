import type { Page } from "@playwright/test";
import { openSidebar, settled, sidebarOverlays } from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

type Side = "left" | "right";

/** Narrow windows show the panel as a dialog over the page. */
const sidePanel = (page: Page, side: Side) =>
  page.getByRole(sidebarOverlays(page) ? "dialog" : "complementary", {
    name: side === "left" ? "Left panel" : "Right panel",
  });

const bar = (page: Page, side: Side) =>
  sidePanel(page, side).getByRole("tablist", {
    name: side === "left" ? "Left panel views" : "Right panel views",
  });

const icon = (page: Page, side: Side, name: string) =>
  bar(page, side).getByRole("tab", { name, exact: true });

const icons = (page: Page, side: Side) =>
  bar(page, side)
    .getByRole("tab")
    .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("aria-label")));

const view = (page: Page, side: Side, name: string) =>
  sidePanel(page, side).getByRole("tabpanel", { name, exact: true });

/** Choose the destination panel from the view icon’s “Move to…” menu. */
async function moveView(page: Page, from: Side, name: string, to: Side) {
  await icon(page, from, name).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await page
    .getByRole("menuitemcheckbox", { name: to === "left" ? "Left panel" : "Right panel" })
    .click();
}

test.afterEach(async ({ request, nido }) => {
  await request.patch(`${nido.webUrl}/v1/settings`, { data: { unset: ["layout.views"] } });
});

test("moves Explorer right with the mouse, keeps it there on reload, and moves it back by keyboard", async ({
  page,
  nido,
}) => {
  // Allow time to move two views, reload, and reorder them.
  test.setTimeout(120_000);
  await page.goto(nido.nestPath);
  await icon(page, "left", "Explorer").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await expect(page.getByRole("menuitemcheckbox")).toHaveText(["Left panel", "Right panel"]);
  await expect(page.getByRole("menuitemcheckbox", { name: "Left panel" })).toBeChecked();
  await page.getByRole("menuitemcheckbox", { name: "Right panel" }).click();

  // Explorer takes focus on the right. Pages replaces it on the left.
  await expect(view(page, "right", "Explorer")).toBeVisible();
  await expect(
    sidePanel(page, "right").getByRole("button", { name: "Search", exact: true }),
  ).toBeVisible();
  await expect(icon(page, "right", "Explorer")).toBeFocused();
  await expect(view(page, "left", "Pages")).toBeVisible();
  // Details is last.
  expect(await icons(page, "right")).toEqual(["Explorer", "Details"]);
  expect(await icons(page, "left")).toEqual(["Pages", "Projects", "Chats"]);

  await page.reload();
  await expect(view(page, "right", "Explorer")).toBeVisible();
  expect(await icons(page, "right")).toEqual(["Explorer", "Details"]);

  // Reorder the right panel without moving Details.
  await moveView(page, "left", "Pages", "right");
  await expect(view(page, "right", "Pages")).toBeVisible();
  expect(await icons(page, "right")).toEqual(["Explorer", "Pages", "Details"]);
  await icon(page, "right", "Pages").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => icons(page, "right")).toEqual(["Pages", "Explorer", "Details"]);
  await expect(icon(page, "right", "Pages")).toBeFocused();

  // Move Explorer back using only the keyboard.
  await icon(page, "right", "Explorer").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitemcheckbox", { name: "Left panel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(view(page, "left", "Explorer")).toBeVisible();
  await expect(icon(page, "left", "Explorer")).toBeFocused();
  expect(await icons(page, "left")).toEqual(["Projects", "Chats", "Explorer"]);
  await expect(view(page, "right", "Pages")).toBeVisible();
});

test("shows an empty right panel after moving Details left and keeps Details visible with no tabs", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await page.getByRole("button", { name: "Open right panel" }).click();
  await moveView(page, "right", "Details", "left");
  await expect(view(page, "left", "Details")).toBeVisible();
  expect(await icons(page, "left")).toEqual(["Explorer", "Pages", "Projects", "Chats", "Details"]);
  const right = sidePanel(page, "right");
  await expect(right.getByRole("heading", { name: "This panel is empty" })).toBeVisible();
  await expect(right.getByText("To bring a view here, open its icon menu")).toBeVisible();
  await expect(right.getByRole("button", { name: "Close right panel" })).toBeVisible();

  // Details stays visible because the panel has other views.
  await page
    .getByRole("tablist", { name: "Open tabs" })
    .getByRole("tab", { name: "Personal" })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close all tabs" }).click();
  await expect(view(page, "left", "Details")).toHaveText("Nothing to show for this tab.");

  await moveView(page, "left", "Explorer", "right");
  await expect(view(page, "right", "Explorer")).toBeVisible();
  await expect(right.getByText("This panel is empty")).toHaveCount(0);
});

test(
  "opens Settings when the left panel has only Details and no tabs",
  layout,
  async ({ page, nido }) => {
    await page.request.patch(`${nido.webUrl}/v1/settings`, {
      data: {
        set: {
          "layout.views": {
            left: ["details"],
            right: ["explorer", "pages", "projects", "chats"],
          },
        },
      },
    });
    await page.goto(`${nido.nestPath}/no-tabs`);
    await openSidebar(page);
    await expect(view(page, "left", "Details")).toHaveText("Nothing to show for this tab.");
    expect(await icons(page, "left")).toEqual(["Details"]);
    await sidePanel(page, "left").getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  },
);

test("shows the held tab on reload when Details is the only left panel view", async ({
  page,
  nido,
}) => {
  await page.request.patch(`${nido.webUrl}/v1/settings`, {
    data: {
      set: {
        "layout.views": {
          left: ["details"],
          right: ["explorer", "pages", "projects", "chats"],
        },
      },
    },
  });
  await page.goto(nido.nestPath);
  await page
    .getByRole("tablist", { name: "Open tabs", exact: true })
    .getByRole("tab", { name: "Personal" })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Left panel" }).click();
  const held = sidePanel(page, "left")
    .getByRole("tablist", { name: "Open tabs in the left panel" })
    .getByRole("tab");
  await expect(held).toHaveText(["Personal"]);
  await icon(page, "left", "Details").click();
  await expect(held).toHaveCount(0);
  await page.reload();
  await expect(held).toHaveText(["Personal"]);
  await expect(icon(page, "left", "Details")).toBeVisible();
  await expect(
    sidePanel(page, "left").getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible();
});

test("keeps views, a held tab, and widths switched after reload", async ({ page, nido }) => {
  test.setTimeout(120_000);
  await page.goto(nido.nestPath);
  const mainTabs = page.getByRole("tablist", { name: "Open tabs", exact: true }).getByRole("tab");
  await mainTabs.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to…" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Right panel" }).click();
  const held = (side: Side) =>
    sidePanel(page, side)
      .getByRole("tablist", { name: `Open tabs in the ${side} panel` })
      .getByRole("tab");
  const width = async (side: Side) =>
    Math.round((await sidePanel(page, side).boundingBox())?.width ?? 0);
  await expect(held("right")).toHaveText(["Personal"]);
  await sidePanel(page, "right")
    .getByRole("tabpanel")
    .getByRole("link", { name: "inbox", exact: true })
    .press("Enter");
  await expect(held("right")).toHaveText(["inbox"]);
  await expect(view(page, "left", "Explorer")).toBeVisible();
  const before = { left: await width("left"), right: await width("right") };
  expect(before.left).not.toBe(before.right);

  await icon(page, "left", "Explorer").click({ button: "right" });
  await expect(page.getByRole("menuitem")).toHaveText([
    "Move up",
    "Move down",
    "Move to…",
    "Switch panels",
  ]);
  await page.getByRole("menuitem", { name: "Switch panels" }).click();
  const switched = async () => {
    await expect(view(page, "right", "Explorer")).toBeVisible();
    await expect(held("left")).toHaveText(["inbox"]);
    await expect(sidePanel(page, "left").getByRole("button", { name: "Back" })).toBeEnabled();
    await expect(icon(page, "left", "Details")).toBeVisible();
    await expect.poll(() => width("left")).toBe(before.right);
    await expect.poll(() => width("right")).toBe(before.left);
  };
  await switched();
  await expect(page.getByRole("status").filter({ hasText: "Panels switched" })).toBeAttached();
  await expect(icon(page, "right", "Explorer")).toBeFocused();
  await expect(sidePanel(page, "left").getByRole("button", { name: "Settings" })).toBeVisible();
  await page.reload();
  await switched();

  // Switch back by keyboard after the reload.
  await icon(page, "right", "Explorer").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(view(page, "left", "Explorer")).toBeVisible();
  await expect(held("right")).toHaveText(["inbox"]);
  await expect(icon(page, "left", "Explorer")).toBeFocused();
  await expect.poll(() => width("left")).toBe(before.left);
  await expect.poll(() => width("right")).toBe(before.right);

  await sidePanel(page, "right").getByRole("button", { name: "Back" }).click();
  await expect(held("right")).toHaveText(["Personal"]);

  // With one panel closed, the open panel changes sides.
  await sidePanel(page, "right").getByRole("button", { name: "Close right panel" }).click();
  await icon(page, "left", "Explorer").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Switch panels" }).click();
  await expect(view(page, "right", "Explorer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open left panel" })).toBeVisible();
});

test("keeps Details closed when switching panels in the Trash", async ({ page, nido }) => {
  test.setTimeout(120_000);
  const switchFrom = async (side: Side, name: string) => {
    await icon(page, side, name).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Switch panels" }).click();
  };
  await page.goto(nido.nestPath);
  await page.getByRole("button", { name: "Open right panel" }).click();
  await expect(view(page, "right", "Details")).toBeVisible();

  // The right panel is still saved as open, but Details has nothing to show in the Trash.
  await page.goto(`${nido.nestPath}/trash`);
  await expect(view(page, "left", "Explorer")).toBeVisible();
  await expect(sidePanel(page, "right")).toHaveCount(0);
  await switchFrom("left", "Explorer");
  await expect(view(page, "right", "Explorer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open left panel" })).toBeVisible();
  await expect(sidePanel(page, "left")).toHaveCount(0);

  await page.goto(nido.nestPath);
  await page.getByRole("button", { name: "Open left panel" }).click();
  await sidePanel(page, "right").getByRole("button", { name: "Maximize" }).click();
  await expect(sidePanel(page, "left")).toHaveCount(0);
  await switchFrom("right", "Explorer");
  await expect(view(page, "left", "Explorer")).toBeVisible();
  await expect(view(page, "right", "Details")).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore" })).toHaveCount(0);

  // Moving the last view out leaves the right panel open and empty.
  await moveView(page, "right", "Details", "left");
  await expect(view(page, "left", "Details")).toBeVisible();
  await switchFrom("left", "Details");
  await expect(view(page, "right", "Details")).toBeVisible();
  await expect(icon(page, "right", "Details")).toBeFocused();
  expect(await icons(page, "right")).toEqual(["Explorer", "Pages", "Projects", "Chats", "Details"]);
  const empty = sidePanel(page, "left").getByRole("heading", { name: "This panel is empty" });
  await expect(empty).toBeVisible();
});

test(
  "closes the first overlay when a view moves to the other panel",
  layout,
  async ({ page, nido }) => {
    const width = page.viewportSize()?.width ?? 0;
    test.skip(width < 640 || width >= 1024, "Only on a tablet do they open over it with Move to…");
    await page.goto(nido.nestPath);
    await openSidebar(page);
    await moveView(page, "left", "Explorer", "right");
    await expect(view(page, "right", "Explorer")).toBeVisible();
    await expect(sidePanel(page, "left")).toHaveCount(0);
    expect(await icons(page, "right")).toEqual(["Explorer", "Details"]);
    // Opening an item closes the panel, as it does on the left.
    await view(page, "right", "Explorer")
      .getByRole("button", { name: "inbox", exact: true })
      .click();
    await expect(sidePanel(page, "right")).toHaveCount(0);
  },
);

test("switches an open overlay and keeps closed panels closed", layout, async ({ page, nido }) => {
  const width = page.viewportSize()?.width ?? 0;
  test.skip(width < 640 || width >= 1024, "Only on a tablet do they open over it with Move to…");
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await icon(page, "left", "Explorer").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Switch panels" }).click();
  await expect(view(page, "right", "Explorer")).toBeVisible();
  await expect(sidePanel(page, "left")).toHaveCount(0);
  await expect(icon(page, "right", "Explorer")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(sidePanel(page, "right")).toHaveCount(0);
  const explorer = page.locator('[data-context="explorer"]');
  await explorer.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Switch panels" }).click();
  await expect(explorer).toBeFocused();
  await expect(sidePanel(page, "left")).toHaveCount(0);
  await expect(sidePanel(page, "right")).toHaveCount(0);
  await expect(page.locator('[data-panel-bar="left"] [data-context="explorer"]')).toBeVisible();
});

test(
  "restores the default views from an empty panel on a phone",
  layout,
  async ({ page, nido }) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 640, "Wider screens have Move to…");
    await page.request.patch(`${nido.webUrl}/v1/settings`, {
      data: {
        set: {
          "layout.views": {
            left: ["explorer", "pages", "projects", "chats", "details"],
            right: [],
          },
        },
      },
    });
    await page.goto(nido.nestPath);
    await page.getByRole("button", { name: "Open right panel" }).click();
    const right = sidePanel(page, "right");
    await expect(right.getByRole("heading", { name: "This panel is empty" })).toBeVisible();
    await expect(right.getByText("To bring a view here")).toHaveCount(0);
    await right.getByRole("button", { name: "Restore default views" }).click();
    await expect(view(page, "right", "Details")).toBeVisible();
  },
);

test(
  "opens the menu on a long press and reorders views on drag",
  layout,
  async ({ page, nido }) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 640, "Only the phone's browser has touch");
    await page.goto(nido.nestPath);
    await openSidebar(page);
    const touch = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      });
    const center = async (name: string) => {
      const box = (await icon(page, "left", name).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    await expect(icon(page, "left", "Pages")).toBeVisible();
    // Wait for the panel to stop moving before measuring the icons.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((each) => each.finished.catch(() => {}))),
    );
    const pages = await center("Pages");
    const chats = await center("Chats");

    // Releasing the icon keeps the menu open. Phones only offer Move up and Move down.
    await send("touchStart", pages.x, pages.y);
    const menu = page.getByRole("menu", { name: "Actions for Pages" });
    await expect(menu).toBeVisible();
    await send("touchEnd");
    await expect(menu.getByRole("menuitem")).toHaveText(["Move up", "Move down"]);
    await menu.getByRole("menuitem", { name: "Move down" }).tap();
    await expect
      .poll(() => icons(page, "left"))
      .toEqual(["Explorer", "Projects", "Pages", "Chats"]);
    await expect(menu).toHaveCount(0);

    await send("touchStart", chats.x, chats.y);
    await expect(page.getByRole("menu", { name: "Actions for Chats" })).toBeVisible();
    await send("touchMove", chats.x, chats.y - 20);
    await expect(icon(page, "left", "Chats")).toHaveAttribute("data-held", "true");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await send("touchMove", pages.x, pages.y);
    await send("touchEnd");
    await expect
      .poll(() => icons(page, "left"))
      .toEqual(["Explorer", "Chats", "Projects", "Pages"]);
  },
);
