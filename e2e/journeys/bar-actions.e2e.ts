import { rm, writeFile } from "node:fs/promises";
import { expect, layout, test } from "../support/fixtures.js";

test(
  "moves Favorite, Share and Copy link into More actions where the bar is under 768px; History is always there",
  layout,
  async ({ page, nido }) => {
    await writeFile(nido.at("resources", "bar-actions.md"), "# Bar actions\n");
    // The worker's Home is shared: this leaves it as it found it.
    try {
      await page.goto(`${nido.nestPath}/open?path=resources/bar-actions.md`);
      await expect(page.getByRole("heading", { name: "Bar actions", exact: true })).toBeVisible();

      const moreActions = page.getByRole("button", { name: "More actions", exact: true });
      // The bar's own width decides, not the window's: the left panel can take some of it.
      const barWidth = await moreActions.evaluate((button) => {
        let element = button.parentElement;
        while (element && getComputedStyle(element).containerName !== "bar") {
          element = element.parentElement;
        }
        return element!.getBoundingClientRect().width;
      });
      const inMenu = barWidth < 768;
      if (test.info().project.name === "phone") expect(inMenu).toBe(true);
      if (test.info().project.name === "desktop") expect(inMenu).toBe(false);

      const favorite = page.getByRole("button", { name: "Favorite" });
      if (inMenu) await expect(favorite).toBeHidden();
      else await expect(favorite).toBeVisible();
      await expect(page.getByRole("button", { name: "History" })).toHaveCount(0);

      await moreActions.click();
      const menu = page.getByRole("menu");
      const items = menu.getByRole("menuitem");
      const phone = page.viewportSize()!.width < 640;
      if (inMenu) {
        await expect(items).toHaveText([
          "Favorite",
          "Share",
          "Copy link",
          "Copy path",
          "Copy full path",
          "Copy page contents",
          "Copy as plain text",
          "Rename",
          "Move",
          "Download",
          ...(phone ? ["Search"] : []),
          "History",
          "View details",
          /^Move to trash/,
          /^Delete/,
        ]);
      } else {
        await expect(items).toHaveText([
          "Copy path",
          "Copy full path",
          "Copy page contents",
          "Copy as plain text",
          "Rename",
          "Move",
          "Download",
          "History",
          "View details",
          /^Move to trash/,
          /^Delete/,
        ]);
      }
      await expect(menu.getByRole("menuitem", { name: "History" })).toBeVisible();
    } finally {
      await rm(nido.at("resources", "bar-actions.md"), { force: true });
    }
  },
);
