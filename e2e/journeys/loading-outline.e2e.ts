import type { Page } from "@playwright/test";
import { expect, layout, servedTest as test } from "../support/fixtures.js";
import { openInExplorer, openSidebar } from "../support/workspace.js";

/** Loads with the app's scripts and stylesheet held back, until the returned function runs. */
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
/** Where the outline's gray shapes are; the panels have other colors. */
const shapes = (page: Page) =>
  outline(page).evaluate((element) =>
    [...element.children]
      .filter((box) => (box as HTMLElement).style.backgroundColor === "var(--outline-shape)")
      .map((box) => {
        const { x, y, width, height } = box.getBoundingClientRect();
        return { x, y, width, height };
      }),
  );

/** Counts frames that show neither the outline nor a page. */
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

// TODO(codex): test names
test(
  "shows the last screen's shapes while Nido loads again, then the page in their place",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "syntax-tour");
    const heading = page.getByRole("heading", { name: "Goals", exact: true });
    await expect(heading).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    const place = (await heading.boundingBox())!;
    // It opens at its top again, so its shapes are those at the top.
    await heading.evaluate((element) => {
      for (let box = element.parentElement; box; box = box.parentElement) box.scrollTop = 9999;
    });

    await page.addInitScript(countBlankFrames);
    const release = await loadHeld(page);
    await expect(outline(page)).toBeVisible();
    // The browser painted it with no stylesheet there yet.
    await expect
      .poll(() => page.evaluate(() => performance.getEntriesByName("first-paint").length))
      .toBe(1);
    const middle = place.y + place.height / 2;
    const bar = (await shapes(page)).find(
      ({ x, y, height }) => Math.abs(x - place.x) <= 1 && y <= middle && middle <= y + height,
    );
    expect(bar).toBeDefined();
    const saved = await page.evaluate(() => sessionStorage.getItem("nido.loadingOutline"));
    expect(saved).not.toMatch(/syntax|goals|resources|personal/i);

    await release();
    await expect(heading).toBeVisible();
    await expect(outline(page)).toHaveCount(0);
    // The title above it is 3 px lower when its font arrives after its height is measured.
    expect(Math.abs((await heading.boundingBox())!.y - place.y)).toBeLessThanOrEqual(4);
    const frames = () =>
      page.evaluate(() => (window as { outlineFrames?: { blank: number } }).outlineFrames);
    expect(await frames()).toEqual({ blank: 0 });
  },
);

/** Loads a page, and checks whether its outline has shapes before the app takes over. */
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

// TODO(codex): test name
test("shows only the panels on a first visit and on another page", async ({ page, nido }) => {
  await checkShapes(page, "none", () => page.goto(nido.nestPath, { waitUntil: "commit" }));
  await checkShapes(page, "none", () =>
    page.goto(`${nido.nestPath}/open?path=resources`, { waitUntil: "commit" }),
  );
});

// TODO(codex): test name
test("shows the page behind Settings, which doesn't open again by itself", async ({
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
