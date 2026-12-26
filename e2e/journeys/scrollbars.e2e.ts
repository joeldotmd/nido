import { openInExplorer } from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

// Scrollbars take room here, as on a desktop that doesn't hide them.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("widens the scrollbar and shows arrows on hover, then restores the thin bar", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "syntax-tour");
  const scroller = page
    .locator("#workspace-tabpanel [aria-busy], #workspace-tabpanel .overflow-y-auto")
    .first();
  await expect(scroller).toBeVisible();
  const box = (await scroller.boundingBox())!;
  // A thin strip: 10px, where the browser's own is wider.
  const strip = await scroller.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error("The scroller isn't an HTML element.");
    const style = getComputedStyle(element);
    return (
      element.offsetWidth -
      element.clientWidth -
      Number.parseFloat(style.borderLeftWidth) -
      Number.parseFloat(style.borderRightWidth)
    );
  });
  expect(strip).toBe(10);
  await expect(scroller).not.toHaveAttribute("data-scrollbar-hover");

  await page.mouse.move(box.x + box.width - 5, box.y + 100);
  await page.mouse.move(box.x + box.width - 4, box.y + 120);
  await expect(scroller).toHaveAttribute("data-scrollbar-hover", "");

  await page.mouse.move(box.x + 100, box.y + 120);
  await expect(scroller).not.toHaveAttribute("data-scrollbar-hover");
});

test(
  "a touch screen keeps its own scrollbars, which take no room",
  layout,
  async ({ page, nido }) => {
    test.skip(!(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)), "touch only");
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "syntax-tour");
    const scroller = page
      .locator("#workspace-tabpanel [aria-busy], #workspace-tabpanel .overflow-y-auto")
      .first();
    await expect(scroller).toBeVisible();
    const strip = await scroller.evaluate((element) => {
      if (!(element instanceof HTMLElement)) throw new Error("The scroller isn't an HTML element.");
      const style = getComputedStyle(element);
      return (
        element.offsetWidth -
        element.clientWidth -
        Number.parseFloat(style.borderLeftWidth) -
        Number.parseFloat(style.borderRightWidth)
      );
    });
    expect(strip).toBe(0);
  },
);
