import type { Page } from "@playwright/test";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";
import { expandInExplorer, openSidebar, sidebarOverlay } from "../support/workspace.js";

/**
 * Wait for the title save response before cleanup. The new folder can appear before the move
 * finishes, and deleting it then leaves an unfinished move in the shared Home.
 */
function titleSaved(page: Page): Promise<unknown> {
  return page.waitForResponse(
    (response) => response.url().includes("/items/title") && response.request().method() === "POST",
  );
}

test("opens a new Page made where a trashed Page of the same name was", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "new-page-journey";
  const trashUrl = `${nido.webUrl}/v1/nests/${nido.personal.id}/trash`;
  await mkdir(nido.at(folder), { recursive: true });
  try {
    // A name no other journey uses: the worker's Home holds their Pages too.
    const seed = "new-page-journey-seed.md";
    await writeFile(nido.at(folder, seed), "# Seed\n");
    await page.goto(nido.nestPath);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Pages" })
      .click();
    // With a plain Markdown file of the folder open, New page makes the next one in that folder.
    // Pages lists only Nido Pages, so the file opens from the Search dialog.
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("textbox", { name: "Find by name" }).fill(seed);
    await page
      .getByRole("dialog", { name: "Search" })
      .getByRole("button", { name: new RegExp(`^${seed.replace(".", "\\.")}`) })
      .click();
    await expect(page.getByRole("heading", { name: "Seed", exact: true })).toBeVisible();
    const newPage = page.getByRole("button", { name: "New page", exact: true });
    const bar = page.getByRole("status", { name: "Trash" });

    await newPage.click();
    await expect(page.getByRole("tab", { name: /Untitled/ })).toBeVisible();
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to trash" }).click();
    await expect(bar).toContainText("This item is in the trash.");

    // The new Page takes the trashed one's name, and its tab shows it, not the trashed one.
    // Both addresses start with the same prefix. Wait for the new page's file.
    const trashedUrl = page.url();
    await newPage.click();
    await expect(page).not.toHaveURL(trashedUrl);
    await expect(page).toHaveURL(/\/p\/untitled-/);
    await expect
      .poll(async () => (await readdir(nido.at(folder))).sort())
      .toEqual([seed, "untitled"].sort());
    await expect(page.getByRole("button", { name: "More actions", exact: true })).toBeVisible();
    await expect(bar).toHaveCount(0);
  } finally {
    const listed = await page.request.get(trashUrl);
    const { entries }: { entries: { id: string; path: string }[] } = await listed.json();
    for (const { id, path } of entries) {
      if (path.startsWith(`${folder}/`)) {
        await page.request.delete(`${trashUrl}/${id}`, { data: { confirmed: true } });
      }
    }
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("saves the title of a new child page and shows it in the tree", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "new-page-inside-journey";
  // A Page in folder form, named so no other journey's Page shares it.
  const seed = "new-page-inside-seed";
  await mkdir(nido.at(folder, seed), { recursive: true });
  try {
    await writeFile(nido.at(folder, seed, "page.md"), "# Inside seed\n");
    await page.goto(nido.nestPath);
    const contexts = page.getByRole("tablist", { name: "Left panel views" });
    await contexts.getByRole("tab", { name: "Pages" }).click();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await pages.getByRole("button", { name: `${folder} contents`, exact: true }).click();
    // The Pages list shows a Nido Page by its title, made from its name.
    await pages.getByRole("button", { name: "New Page Inside Seed", exact: true }).click();
    // Says whether the seed opened at all, before waiting for its text.
    await expect(page).toHaveURL(new RegExp(`/p/${seed}-`));
    await expect(page.getByRole("heading", { name: "Inside seed", exact: true })).toBeVisible();

    // Exact: the seed's title, "New Page Inside Seed", holds the words too.
    await page.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/untitled-/);
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["page.md", "untitled"]);

    // Type over the selection. Enter should rename the folder and move focus to the body.
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Untitled");
    await page.keyboard.type("Trip plan");
    const answered = titleSaved(page);
    await page.keyboard.press("Enter");
    await answered;
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["page.md", "trip-plan"]);
    await expect(page.locator("article [contenteditable=true]")).toBeFocused();
    await expect(page).toHaveURL(/\/p\/trip-plan-/);
    const saved = await readFile(nido.at(folder, seed, "trip-plan", "page.md"), "utf8");
    expect(saved).toContain("title: Trip plan");

    // Check the selected child under its expanded parent in Pages, then check the parent in
    // Explorer.
    await expect(pages.locator('[aria-current="page"]')).toHaveText("Trip plan");
    await contexts.getByRole("tab", { name: "Explorer" }).click();
    const explorer = page.getByRole("navigation", { name: "Explorer" });
    await expect(explorer.getByRole("button", { name: `${seed} contents` })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // Explorer shows the folder name derived from the title.
    await expect(explorer.getByRole("button", { name: "trip-plan", exact: true })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("keeps the new page title selected after the sidebar closes @layout", async ({
  page,
  nido,
}) => {
  // Use a separate folder so only this page appears.
  const folder = "new-page-title-journey";
  // Give the parent page a unique name in the shared Home.
  const seed = "new-page-title-seed";
  await mkdir(nido.at(folder, seed), { recursive: true });
  try {
    await writeFile(nido.at(folder, seed, "page.md"), "# Title seed\n");
    await page.goto(nido.nestPath);
    await openSidebar(page);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Pages" })
      .click();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await pages.getByRole("button", { name: `${folder} contents`, exact: true }).click();
    await pages.getByRole("button", { name: "New Page Title Seed", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Title seed", exact: true })).toBeVisible();

    // Below 1024px, slow the sidebar animation tenfold so the title takes focus before the overlay
    // tries to return it.
    await openSidebar(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await page.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/untitled-/);
    await expect(sidebarOverlay(page)).toBeHidden();
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Untitled");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.keyboard.type("Packing list");
    const answered = titleSaved(page);
    await page.keyboard.press("Enter");
    await answered;
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["packing-list", "page.md"]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

for (const tree of ["Pages", "Explorer"] as const) {
  test(`keeps the new page title selected after the ${tree} row menu closes @layout`, async ({
    page,
    nido,
  }) => {
    // Use a separate folder so only this page appears.
    const folder = `new-page-title-menu-${tree.toLowerCase()}`;
    const seed = `new-page-title-menu-${tree.toLowerCase()}-seed`;
    await mkdir(nido.at(folder, seed), { recursive: true });
    try {
      await writeFile(nido.at(folder, seed, "page.md"), "# Row menu seed\n");
      await page.goto(nido.nestPath);
      if (tree === "Pages") {
        await openSidebar(page);
        await page
          .getByRole("tablist", { name: "Left panel views" })
          .getByRole("tab", { name: "Pages" })
          .click();
        await page
          .getByRole("navigation", { name: "Pages" })
          .getByRole("button", { name: `${folder} contents`, exact: true })
          .click();
      } else {
        await expandInExplorer(page, folder);
      }
      // Find the parent by title in Pages and by folder name in Explorer.
      const shown = tree === "Pages" ? "New Page Title Menu Pages Seed" : seed;
      const row = page
        .getByRole("navigation", { name: tree })
        .getByRole("button", { name: shown, exact: true });

      // Slow the menu animation tenfold so a late return of focus to the row would interrupt title
      // selection.
      await row.click({ button: "right" });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
      await page.getByRole("menuitem", { name: "New page", exact: true }).click();
      await expect(page).toHaveURL(/\/p\/untitled-/);
      await expect(page.getByRole("menu")).toHaveCount(0);
      const title = page.getByRole("textbox", { name: "Title" });
      await expect(title).toBeFocused();
      await expect(title).toHaveValue("Untitled");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
      await page.keyboard.type("Reading list");
      const answered = titleSaved(page);
      await page.keyboard.press("Enter");
      await answered;
      await expect
        .poll(async () => (await readdir(nido.at(folder, seed))).sort())
        .toEqual(["page.md", "reading-list"]);
    } finally {
      await rm(nido.at(folder), { recursive: true, force: true });
    }
  });
}

test("keeps the new page title selected after Explorer's New menu closes @layout", async ({
  page,
  nido,
}) => {
  // Use a separate folder so only this page appears.
  const folder = "new-page-title-explorer-new";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    // Open the folder by its address so Explorer creates the page inside it.
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    await expect(page.getByRole("heading", { name: folder, exact: true })).toBeVisible();
    await openSidebar(page);

    // Slow the menu animation tenfold so the title takes focus before the menu tries to return it
    // to New.
    await page.getByRole("button", { name: "New", exact: true }).click();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await page.getByRole("menuitem", { name: "Page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/untitled-/);
    await expect(page.getByRole("menu")).toHaveCount(0);
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Untitled");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.keyboard.type("Shopping list");
    const answered = titleSaved(page);
    await page.keyboard.press("Enter");
    await answered;
    await expect.poll(async () => await readdir(nido.at(folder))).toEqual(["shopping-list"]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
