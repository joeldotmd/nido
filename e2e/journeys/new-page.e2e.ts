import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";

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

test("makes a new Page inside the open Page and shows it in the tree", async ({ page, nido }) => {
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

    // The new Page is the shown row in the list, inside its Page, opened in the tree, and in the
    // Explorer the Page it went in is open.
    await expect(pages.locator('[aria-current="page"]')).toHaveText("Untitled");
    await contexts.getByRole("tab", { name: "Explorer" }).click();
    const explorer = page.getByRole("navigation", { name: "Explorer" });
    await expect(explorer.getByRole("button", { name: `${seed} contents` })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // Explorer shows the folder name derived from the title.
    await expect(explorer.getByRole("button", { name: "untitled", exact: true })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
