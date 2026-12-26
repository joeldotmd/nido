import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";
import { expandInExplorer, openSidebar, sidebarOverlay } from "../support/workspace.js";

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
      .getByRole("tablist", { name: "Contexts" })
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
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Move to trash" }).click();
    await expect(bar).toContainText("This item is in the trash.");

    // The new Page takes the trashed one's name, and its tab shows it, not the trashed one.
    // The trashed Page's address starts with Untitled- too, so wait for the new one's file.
    const trashedUrl = page.url();
    await newPage.click();
    await expect(page).not.toHaveURL(trashedUrl);
    await expect(page).toHaveURL(/\/p\/Untitled-/);
    await expect
      .poll(async () => (await readdir(nido.at(folder))).sort())
      .toEqual(["Untitled", seed]);
    await expect(page.getByRole("button", { name: "More actions" })).toBeVisible();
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

test("makes a new Page inside the open Page, names it, and shows it in the tree", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "new-page-inside-journey";
  // A Page in folder form, named so no other journey's Page shares it.
  const seed = "new-page-inside-seed";
  await mkdir(nido.at(folder, seed), { recursive: true });
  try {
    await writeFile(nido.at(folder, seed, "page.md"), "# Inside seed\n");
    await page.goto(nido.nestPath);
    const contexts = page.getByRole("tablist", { name: "Contexts" });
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
    await expect(page).toHaveURL(/\/p\/Untitled-/);
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["Untitled", "page.md"]);

    // Its name opens in the breadcrumb as a field, selected: typing names the Page.
    const name = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("textbox", {
      name: "Name",
    });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Untitled");
    await page.keyboard.type("Trip plan");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["Trip plan", "page.md"]);
    await expect(name).toHaveCount(0);

    // Pages shows the title “Trip Plan”. Explorer keeps the name “Trip plan” under its parent.
    await expect(pages.locator('[aria-current="page"]')).toHaveText("Trip Plan");
    await contexts.getByRole("tab", { name: "Explorer" }).click();
    const explorer = page.getByRole("navigation", { name: "Explorer" });
    await expect(explorer.getByRole("button", { name: `${seed} contents` })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(explorer.getByRole("button", { name: "Trip plan", exact: true })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("a new Page's name is ready to type over, also once the sidebar's overlay closes @layout", async ({
  page,
  nido,
}) => {
  // Its own folder, so the new Page is the only one in it.
  const folder = "new-page-name-journey";
  // A Page in folder form, named so no other journey's Page shares it.
  const seed = "new-page-name-seed";
  await mkdir(nido.at(folder, seed), { recursive: true });
  try {
    await writeFile(nido.at(folder, seed, "page.md"), "# Name seed\n");
    await page.goto(nido.nestPath);
    await openSidebar(page);
    await page
      .getByRole("tablist", { name: "Contexts" })
      .getByRole("tab", { name: "Pages" })
      .click();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await pages.getByRole("button", { name: `${folder} contents`, exact: true }).click();
    // Find the Page by the title Pages derives from its folder name.
    await pages.getByRole("button", { name: "New Page Name Seed", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Name seed", exact: true })).toBeVisible();

    // Below 1024px, New page closes the overlay as the Page opens; the name field keeps focus.
    // Animations run ten times slower, so the field shows before the overlay has finished
    // closing, as on a fast machine, and the overlay's focus-back comes after it.
    await openSidebar(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await page.getByRole("button", { name: "New page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/Untitled-/);
    await expect(sidebarOverlay(page)).toBeHidden();
    const name = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("textbox", {
      name: "Name",
    });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Untitled");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.keyboard.type("Packing list");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["Packing list", "page.md"]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

for (const tree of ["Pages", "Explorer"] as const) {
  test(`a new Page made from a row's menu in ${tree} has its name ready to type over @layout`, async ({
    page,
    nido,
  }) => {
    // Its own folder, so the new Page is the only one in it.
    const folder = `new-page-row-menu-${tree.toLowerCase()}`;
    const seed = `new-page-row-menu-${tree.toLowerCase()}-seed`;
    await mkdir(nido.at(folder, seed), { recursive: true });
    try {
      await writeFile(nido.at(folder, seed, "page.md"), "# Row menu seed\n");
      await page.goto(nido.nestPath);
      if (tree === "Pages") {
        await openSidebar(page);
        await page
          .getByRole("tablist", { name: "Contexts" })
          .getByRole("tab", { name: "Pages" })
          .click();
        await page
          .getByRole("navigation", { name: "Pages" })
          .getByRole("button", { name: `${folder} contents`, exact: true })
          .click();
      } else {
        await expandInExplorer(page, folder);
      }
      // Pages shows the title derived from the folder name. Explorer shows the folder name itself.
      const shown = tree === "Pages" ? "New Page Row Menu Pages Seed" : seed;
      const row = page
        .getByRole("navigation", { name: tree })
        .getByRole("button", { name: shown, exact: true });

      // The menu leaves focus for the field, not the row. Animations run ten times slower, so the
      // field shows before the menu has finished closing, and the menu's focus-back comes after it.
      await row.click({ button: "right" });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
      await page.getByRole("menuitem", { name: "New page", exact: true }).click();
      await expect(page).toHaveURL(/\/p\/Untitled-/);
      await expect(page.getByRole("menu")).toHaveCount(0);
      const name = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("textbox", {
        name: "Name",
      });
      await expect(name).toBeFocused();
      await expect(name).toHaveValue("Untitled");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
      await page.keyboard.type("Reading list");
      await page.keyboard.press("Enter");
      await expect
        .poll(async () => (await readdir(nido.at(folder, seed))).sort())
        .toEqual(["Reading list", "page.md"]);
    } finally {
      await rm(nido.at(folder), { recursive: true, force: true });
    }
  });
}

test("a new Page made from the Explorer's New has its name ready to type over @layout", async ({
  page,
  nido,
}) => {
  // Its own folder, so the new Page is the only one in it.
  const folder = "new-page-explorer-new";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    // Its address opens it, so New in the Explorer makes the Page in it.
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    await expect(page.getByRole("heading", { name: folder, exact: true })).toBeVisible();
    await openSidebar(page);

    // The menu leaves focus for the field, not "New". Animations run ten times slower, so the
    // field shows before the menu has finished closing, and the menu's focus-back comes after it.
    await page.getByRole("button", { name: "New", exact: true }).click();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Animation.enable");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    await page.getByRole("menuitem", { name: "Page", exact: true }).click();
    await expect(page).toHaveURL(/\/p\/Untitled-/);
    await expect(page.getByRole("menu")).toHaveCount(0);
    const name = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("textbox", {
      name: "Name",
    });
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Untitled");
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.keyboard.type("Shopping list");
    await page.keyboard.press("Enter");
    await expect.poll(async () => await readdir(nido.at(folder))).toEqual(["Shopping list"]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
