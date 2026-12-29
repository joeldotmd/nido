import type { Page } from "@playwright/test";
import { expect, layout, servedTest as test } from "../support/fixtures.js";
import { openInExplorer, openSidebar } from "../support/workspace.js";

/** Hold requests for scripts and stylesheets until the test calls the returned function. */
async function loadHeld(
  page: Page,
  load: () => Promise<unknown> = () => page.reload({ waitUntil: "commit" }),
): Promise<() => Promise<void>> {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/assets/**", async (route) => {
    await held;
    await route.continue();
  });
  await load();
  return async () => {
    release();
    await page.unrouteAll({ behavior: "wait" });
  };
}

const outline = (page: Page) => page.locator("#loading-outline");
/** Return the bounds of the gray shapes, excluding the panels and dividers. */
const shapes = (page: Page) =>
  outline(page).evaluate((element) =>
    [...element.querySelectorAll("div")]
      .filter((box) => box.style.backgroundColor === "var(--outline-shape)")
      .map((box) => {
        const { x, y, width, height } = box.getBoundingClientRect();
        return { x, y, width, height };
      }),
  );

/** Count frames where the outline is gone and the page is still blank. */
function countBlankFrames() {
  const seen = { blank: 0 };
  Object.assign(window, { outlineFrames: seen });
  const look = () => {
    if (document.readyState !== "loading") {
      const page = document.querySelector('main [role="tabpanel"] > *');
      const waits = document.querySelector("[data-placeholders-wait]");
      if (!document.getElementById("loading-outline") && (!page || waits)) seen.blank += 1;
      if (page && !waits) return;
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

test(
  "paints the saved outline before the stylesheet loads and reveals the page without a blank frame",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "syntax-tour");
    const heading = page.getByRole("heading", { name: "Goals", exact: true });
    await expect(heading).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    const place = (await heading.boundingBox())!;
    const back = page.getByRole("button", { name: "Go back" }).locator("svg");
    const backPlace = (await back.boundingBox())!;
    // Scroll away from the heading. The outline should still match the top of the page, where it
    // opens on reload.
    await heading.evaluate((element) => {
      for (let box = element.parentElement; box; box = box.parentElement) box.scrollTop = 9999;
    });

    await page.addInitScript(countBlankFrames);
    const release = await loadHeld(page);
    await expect(outline(page)).toBeVisible();
    // Check for a first paint while the stylesheet request is still on hold.
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByName("first-paint").length))
      .toBe(1);
    const middle = place.y + place.height / 2;
    const bar = (await shapes(page)).find(
      ({ x, y, height }) => Math.abs(x - place.x) <= 1 && y <= middle && middle <= y + height,
    );
    expect(bar).toBeDefined();
    // Check that an SVG appears where the Back button was and that the outline has no interactive
    // controls.
    const icons = await outline(page)
      .locator("svg")
      .evaluateAll((list) => list.map((icon) => icon.getBoundingClientRect().toJSON() as DOMRect));
    expect(
      icons.some(({ x, y }) => Math.abs(x - backPlace.x) <= 1 && Math.abs(y - backPlace.y) <= 1),
    ).toBe(true);
    await expect(outline(page).locator("button, a, input, [tabindex]")).toHaveCount(0);
    const saved = await page.evaluate(() => sessionStorage.getItem("nido.loadingOutline"));
    expect(saved).not.toMatch(/syntax|goals|resources|personal/i);

    await release();
    await expect(heading).toBeVisible();
    await expect(outline(page)).toHaveCount(0);
    // Allow for a 3px shift if the title font loads after the field height is measured.
    expect(Math.abs((await heading.boundingBox())!.y - place.y)).toBeLessThanOrEqual(4);
    const frames = () =>
      page.evaluate(() => (window as { outlineFrames?: { blank: number } }).outlineFrames);
    expect(await frames()).toEqual({ blank: 0 });
  },
);

/** Check the outline before releasing the app assets, then wait for the page to finish loading. */
async function checkShapes(page: Page, count: "some" | "none", load?: () => Promise<unknown>) {
  const release = await loadHeld(page, load);
  await expect(outline(page)).toBeVisible();
  const drawn = (await shapes(page)).length;
  if (count === "none") expect(drawn).toBe(0);
  else expect(drawn).toBeGreaterThan(5);
  await release();
  await expect(page.locator("h1.nido-page-title")).toBeVisible();
  await expect(outline(page)).toHaveCount(0);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

test("shows only panels on the first visit and when opening a different page", async ({
  page,
  nido,
}) => {
  await checkShapes(page, "none", () => page.goto(nido.nestPath, { waitUntil: "commit" }));
  await checkShapes(page, "none", () =>
    page.goto(`${nido.nestPath}/open?path=resources`, { waitUntil: "commit" }),
  );
});

test("outlines the page behind Settings and leaves Settings closed after reload", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await expect(page.locator("h1.nido-page-title")).toHaveText("Personal");
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await openSidebar(page);
  await page.getByRole("button", { name: "Settings" }).first().click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await checkShapes(page, "some");
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
});
