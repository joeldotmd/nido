import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../support/fixtures.js";
import { breadcrumbItem, explorerItem, openInExplorer } from "../support/workspace.js";

/**
 * Opening a folder or the Nest in a side panel should leave the main tab selected and the browser
 * address unchanged.
 */

const mainTabs = (page: Page) =>
  page.getByRole("tablist", { name: "Open tabs", exact: true }).getByRole("tab");
const tabsIn = (page: Page, side: "left" | "right") =>
  page.getByRole("tablist", { name: `Open tabs in the ${side} panel` }).getByRole("tab");

async function openIn(page: Page, element: Locator, panel: string) {
  await element.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in…" }).click();
  await page.getByRole("menuitem", { name: panel }).click();
}

test("opens a folder on the right and the Nest on the left without changing the main tab", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "samples");
  await expect(breadcrumbItem(page)).toHaveText("samples");
  const { pathname } = new URL(page.url());

  await openIn(page, explorerItem(page, "inbox"), "Right panel");
  await expect(tabsIn(page, "right")).toHaveText(["inbox"]);
  await expect(page).toHaveURL((url) => url.pathname === pathname);

  // The picker's own menu, by its right-click; a click still lists the Nests.
  const picker = page.getByRole("button", { name: /^Choose Nest, / });
  await openIn(page, picker, "Left panel");
  await expect(tabsIn(page, "left")).toHaveCount(1);
  await expect(page).toHaveURL((url) => url.pathname === pathname);
  await expect(mainTabs(page).filter({ hasText: "samples" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("redirects the old /pages address to the top of the Nest", async ({ page, nido }) => {
  await page.goto(`${nido.nestPath}/pages`);
  await expect(page).toHaveURL((url) => url.pathname === nido.nestPath);
});
