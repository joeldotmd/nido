import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";
import { expandInExplorer } from "../support/workspace.js";

test("makes a Collection, names it, adds an item and renames it in the table", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "new-collection-journey";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    await page
      .getByRole("navigation", { name: "Explorer" })
      .getByRole("button", { name: folder, exact: true })
      .click({ button: "right" });
    await page.getByRole("menuitem", { name: "New collection", exact: true }).click();

    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Untitled");
    await expect(page.getByRole("combobox", { name: "Mode" })).toContainText("Collection");
    await expect(page.getByRole("tab", { name: "Table", selected: true })).toBeVisible();
    await page.keyboard.type("Reading list");
    await page.keyboard.press("Enter");
    await expect.poll(() => readdir(nido.at(folder))).toEqual(["reading-list"]);
    await expect(page).toHaveURL(/\/p\/reading-list-/);

    const table = page.getByRole("table");
    await table.getByRole("button", { name: "New", exact: true }).click();
    await page.keyboard.type("First book");
    await page.keyboard.press("Enter");
    await expect(table.getByRole("button", { name: "Title: First book" })).toBeVisible();
    await page.keyboard.press("Escape");
    const list = nido.at(folder, "reading-list");
    await expect.poll(async () => (await readdir(list)).sort()).toEqual(["first-book", "page.md"]);

    await table.getByRole("button", { name: "Title: First book" }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Second book");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await readdir(list)).sort()).toEqual(["page.md", "second-book"]);
    expect(
      await readFile(nido.at(folder, "reading-list", "second-book", "page.md"), "utf8"),
    ).toContain("title: Second book");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
