import { expect, test } from "../support/fixtures.js";
import { editorTitle, openSidebar } from "../support/workspace.js";

test("says when Nido can't be reached, and recovers when it's back", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  const notice = page.getByRole("status").filter({ hasText: "Unable to connect to the server." });
  await expect(editorTitle(page)).toHaveText("Personal");
  await expect(notice).toHaveCount(0);

  await nido.stopApi();
  try {
    await expect(notice).toBeVisible();
    // One notice at a time: the Settings window adds no banner of its own, and the notice stays
    // in view above it.
    await openSidebar(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings).toBeVisible();
    // Its reason is left for screen readers only.
    await expect(settings.getByRole("alert")).toHaveClass(/\bsr-only\b/);
    // The modal hides the page from screen readers, so this finds the notice by its text alone;
    // inside the window, the disabled controls give the reason.
    await expect(
      page.locator('[role="status"]', { hasText: "Unable to connect to the server." }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    await nido.startApi();
  }
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(editorTitle(page)).toHaveText("Personal");
});
