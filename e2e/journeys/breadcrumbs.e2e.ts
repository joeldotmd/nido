import { mkdir, rm, writeFile } from "node:fs/promises";
import { editorTitle } from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

test(
  "folds a deep path's folders into “…”, whose menu opens each folder",
  layout,
  async ({ page, nido }) => {
    const folder = "crumb-travel/2026/portugal/lisbon";
    await mkdir(nido.at(folder), { recursive: true });
    await writeFile(nido.at(folder, "trip-plan.md"), "# Trip plan\n");
    // The worker's Home is shared: this leaves it as it found it.
    try {
      await page.goto(`${nido.nestPath}/open?path=${folder}/trip-plan.md`);
      await expect(page.getByRole("heading", { name: "Trip plan", exact: true })).toBeVisible();

      const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
      await expect(crumbs.getByText("trip-plan.md")).toHaveAttribute("aria-current", "page");
      // The Nest folds first; the folders still in view are the nearest ones. On a phone the bar's
      // buttons leave room for "…" and the page alone.
      await expect(crumbs.getByRole("button", { name: "Show path" })).toBeVisible();
      const shown = await crumbs.getByRole("link").allTextContents();
      expect(["crumb-travel", "2026", "portugal", "lisbon"].slice(4 - shown.length)).toEqual(shown);
      expect(shown).not.toContain("crumb-travel");
      // Nothing scrolls sideways or runs past the bar, not even the folded crumbs out of view.
      const nav = (await crumbs.boundingBox())!;
      expect(nav.x + nav.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(await crumbs.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );

      await crumbs.getByRole("button", { name: "Show path" }).click();
      const menu = page.getByRole("menu", { name: "Show path" });
      await expect(menu.getByRole("menuitem")).toHaveText([
        "Personal",
        "crumb-travel",
        "2026",
        "portugal",
        "lisbon",
      ]);
      await menu.getByRole("menuitem", { name: "2026" }).click();
      await expect(editorTitle(page)).toHaveText("2026");
      await expect(crumbs.getByText("2026", { exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
    } finally {
      await rm(nido.at("crumb-travel"), { recursive: true, force: true });
    }
  },
);
