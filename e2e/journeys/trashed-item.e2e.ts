import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

/**
 * A trashed item, read-only under the red bar, through the real API and Core, on files in the
 * worker's sample Home. Each journey uses a folder of its own, since journeys in a worker share the
 * Home.
 */

test("an open Page gets the red bar when it's trashed, keeps it after a reload, and is typed in again after Restore", async ({
  page,
  nido,
}) => {
  // It opens a Page, reloads it and opens it again after Restore: three first reads of the app.
  test.setTimeout(120_000);
  const folder = "trashed-page-journey";
  await mkdir(nido.at(folder));
  try {
    const file = nido.at(folder, "letter.md");
    await writeFile(file, "# Letter\n\nDear Ana,\n");
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "letter.md");
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
    // Opening the Page writes its ID, which the bar's tab follows.
    await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
    const address = page.url();

    const trashed = await page.request.post(`${nido.webUrl}/v1/nests/${nido.personal.id}/trash`, {
      data: { path: `${folder}/letter.md` },
    });
    expect(trashed.ok()).toBe(true);
    const bar = page.getByRole("status", { name: "Trash" });
    await expect(bar).toContainText("This item is in the trash.");
    await expect(page.locator(".nido-page-content [contenteditable=false]")).toBeVisible();
    await expect(page.getByText("Dear Ana,")).toBeVisible();
    expect(page.url()).toBe(address);

    await page.reload();
    await expect(bar).toContainText("This item is in the trash.");

    await bar.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("dialog", { name: `Restored ${folder}/letter.md` })).toBeVisible();
    await expect(bar).toHaveCount(0);
    await access(file);
    await expect(page).toHaveURL(address);

    await page.getByText("Dear Ana,").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" Hello.");
    await expect.poll(() => readFile(file, "utf8")).toContain("Dear Ana, Hello.");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("an open Page whose file is removed on disk keeps its text under the red bar, and Restore writes it back", async ({
  page,
  nido,
}) => {
  const folder = "deleted-page-journey";
  await mkdir(nido.at(folder));
  try {
    const file = nido.at(folder, "letter.md");
    await writeFile(file, "# Letter\n\nDear Ana,\n");
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "letter.md");
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
    // Opening the Page writes its ID, which Restore brings back.
    await expect.poll(() => readFile(file, "utf8")).toMatch(/^\s+id: \S+$/m);
    const address = page.url();

    await rm(file);
    const bar = page.getByRole("status", { name: "Trash" });
    await expect(bar).toContainText("This item was deleted.");
    await expect(page.locator(".nido-page-content [contenteditable=false]")).toBeVisible();
    await expect(page.getByText("Dear Ana,")).toBeVisible();
    expect(page.url()).toBe(address);

    await bar.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("dialog", { name: `Restored ${folder}/letter.md` })).toBeVisible();
    await expect(bar).toHaveCount(0);
    await expect.poll(() => readFile(file, "utf8")).toContain("Dear Ana,");
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("a trashed folder opens from the Trash, its rows open nothing", async ({ page, nido }) => {
  const folder = "trashed-folder-journey";
  await mkdir(nido.at(folder, "receipts"), { recursive: true });
  try {
    await writeFile(nido.at(folder, "receipts", "hotel.txt"), "Hotel\n");
    await writeFile(nido.at(folder, "receipts", "taxi.txt"), "Taxi\n");
    const trashed = await page.request.post(`${nido.webUrl}/v1/nests/${nido.personal.id}/trash`, {
      data: { path: `${folder}/receipts` },
    });
    expect(trashed.ok()).toBe(true);

    await page.goto(nido.nestPath);
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    const table = page.getByRole("table", { name: "Trash" });
    await table.getByRole("link", { name: "receipts", exact: true }).click();
    await expect(page).toHaveURL(/\/trash\/[0-9a-f-]+$/);
    await expect(page.getByRole("status", { name: "Trash" })).toContainText(
      "This item is in the trash.",
    );
    const listing = page.getByRole("table").filter({ hasText: "hotel.txt" });
    await expect(listing.getByText("taxi.txt")).toBeVisible();
    await expect(listing.getByRole("link")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add" })).toHaveCount(0);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
