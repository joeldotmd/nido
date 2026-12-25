import { compactId } from "@nido/core/addresses";
import type { Page } from "@playwright/test";
import { expect, servedTest as test } from "../support/fixtures.js";
import { editorTitle, openInExplorer, openSidebar } from "../support/workspace.js";

test("opens a Page from the Web app the API serves, and reloads on its address", async ({
  page,
  nido,
}) => {
  const tourAddress = `${nido.nestPath}/p/syntax-tour-${compactId(nido.personal.pageIds["resources/syntax-tour"]!)}`;

  // The sample Home opens at its first Nest.
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`${nido.nestPath}$`));
  await expect(editorTitle(page)).toHaveText("Personal");

  await openInExplorer(page, "resources", "syntax-tour");
  await expect(page).toHaveURL(new RegExp(`${tourAddress}$`));
  await expect(page.getByRole("heading", { name: "Syntax Tour", exact: true })).toBeVisible();

  // The API answers the Page's address with the Web app, which opens the Page again.
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`${tourAddress}$`));
  await expect(page.getByRole("heading", { name: "Syntax Tour", exact: true })).toBeVisible();
});

test("can be installed as an app", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await expect(editorTitle(page)).toHaveText("Personal");
  // Chromium's own install check: the manifest and its icons load from the API, and they're enough
  // for the browser to offer to install Nido.
  const devTools = await page.context().newCDPSession(page);
  const { errors, manifest } = await devTools.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  expect(manifest).toMatchObject({ name: "Nido" });
  const { installabilityErrors } = await devTools.send("Page.getInstallabilityErrors");
  expect(installabilityErrors).toEqual([]);

  // The installed app starts at the Nest this browser opened last, as `/` does.
  const { start_url: start } = (await (await page.request.get("/manifest.webmanifest")).json()) as {
    start_url: string;
  };
  await page.goto(start);
  await expect(page).toHaveURL(new RegExp(`${nido.nestPath}$`));
  await expect(editorTitle(page)).toHaveText("Personal");

  // The favicon and iOS's home screen icon load too.
  const icons = await page
    .locator('link[rel="icon"], link[rel="apple-touch-icon"]')
    .evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
  expect(icons).toHaveLength(2);
  for (const icon of icons) {
    const response = await page.request.get(icon);
    expect(response.ok(), icon).toBe(true);
    expect(response.headers()["content-type"]).toBe("image/png");
  }
});

// What the page shows in each frame, from its first frame until the app draws.
function recordFrames() {
  const frames: string[] = [];
  Object.assign(window, { themeFrames: frames });
  const record = () => {
    const root = document.documentElement;
    const theme = root.classList.contains("dark") ? "dark" : "light";
    const background = document.body ? getComputedStyle(document.body).backgroundColor : "no body";
    const titleBar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;
    frames.push(
      `${theme}, color-scheme ${getComputedStyle(root).colorScheme}, ${background}, title bar ${titleBar}`,
    );
    if (!document.getElementById("root")?.firstElementChild) requestAnimationFrame(record);
  };
  requestAnimationFrame(record);
}

// Dark's tabs row color (`--chrome`), which an installed app's title bar takes.
const DARK_TITLE_BAR = "#1A1A1A";

/** Opens Settings at Appearance and returns the Color theme choice named `name`. */
async function colorThemeChoice(page: Page, name: "Dark" | "System") {
  await openSidebar(page);
  await page.getByRole("button", { name: "Settings" }).first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Appearance" }).click();
  // Exact, since Surface style has a Dark glass choice.
  return settings.getByRole("radio", { name, exact: true });
}

test.describe("on a light system", () => {
  test.use({ colorScheme: "light" });

  test("paints the Dark theme from the first frame, even when settings arrive late", async ({
    page,
    nido,
    request,
  }) => {
    await page.goto(nido.nestPath);
    await (await colorThemeChoice(page, "Dark")).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.keyboard.press("Escape");
    try {
      // Scrollbars and native controls follow the theme, not the system.
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
        .toBe("dark");
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

      // Settings arrive after the app stops waiting for them, so it draws without them first.
      await page.route("**/v1/settings/events**", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        await route.continue();
      });
      await page.addInitScript(recordFrames);
      await page.reload();
      await expect(editorTitle(page)).toHaveText("Personal");
      const frames = await page.evaluate(() => (window as { themeFrames?: string[] }).themeFrames);
      expect(new Set(frames)).toEqual(
        new Set([`dark, color-scheme dark, ${background}, title bar ${DARK_TITLE_BAR}`]),
      );

      // Still Dark once the settings arrive and enable the choice.
      const dark = await colorThemeChoice(page, "Dark");
      await expect(dark).toBeEnabled();
      await expect(dark).toBeChecked();
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    } finally {
      await request.patch(`${nido.webUrl}/v1/settings`, { data: { unset: ["appearance.theme"] } });
    }
  });
});

test.describe("on a dark system", () => {
  test.use({ colorScheme: "dark" });

  test("System paints the system's mode from the first frame, and follows it as it changes", async ({
    page,
    nido,
    request,
  }) => {
    await page.goto(nido.nestPath);
    await (await colorThemeChoice(page, "System")).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.keyboard.press("Escape");
    try {
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
        .toBe("dark");
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

      await page.addInitScript(recordFrames);
      await page.reload();
      await expect(editorTitle(page)).toHaveText("Personal");
      const frames = await page.evaluate(() => (window as { themeFrames?: string[] }).themeFrames);
      expect(new Set(frames)).toEqual(
        new Set([`dark, color-scheme dark, ${background}, title bar ${DARK_TITLE_BAR}`]),
      );

      // The system turns light while Nido is open.
      await page.emulateMedia({ colorScheme: "light" });
      await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme))
        .toBe("light");
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#F6F6F6");
    } finally {
      await request.patch(`${nido.webUrl}/v1/settings`, { data: { unset: ["appearance.theme"] } });
    }
  });
});
