import { mkdir, readdir, rm, stat } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

/** Opens Contents' +, picks `row`, and answers its dialog with `name`. */
async function makeFromAdd(page: Page, row: "New folder" | "New file", name: string) {
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: row }).click();
  const dialog = page.getByRole("dialog", { name: row });
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  await dialog.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect(dialog).toHaveCount(0);
}

test("makes a Page, a folder and a file from Contents' +", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "resources/new-from-add";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "new-from-add");

    // Escape makes nothing.
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "New folder" }).click();
    await page.getByRole("dialog", { name: "New folder" }).getByRole("textbox").fill("unused");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "New folder" })).toHaveCount(0);
    expect(await readdir(nido.at(folder))).toEqual([]);

    // New file makes an empty file in the folder shown, and opens it.
    await makeFromAdd(page, "New file", "todo.txt");
    await expect(page).toHaveURL(/todo-txt/);
    expect((await stat(nido.at(folder, "todo.txt"))).size).toBe(0);

    // New folder, from the folder shown again, makes the folder there and opens it.
    await openInExplorer(page, "new-from-add");
    await makeFromAdd(page, "New folder", "tickets");
    expect((await stat(nido.at(folder, "tickets"))).isDirectory()).toBe(true);
    await expect(page.getByText("Nothing inside")).toBeVisible();

    // New page, from the folder shown, makes an Untitled Page there at once and opens it.
    await openInExplorer(page, "new-from-add");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "New page" }).click();
    await expect(page).toHaveURL(/\/p\/Untitled-/);
    expect((await readdir(nido.at(folder))).sort()).toEqual(["Untitled", "tickets", "todo.txt"]);
    // Its name waits in the breadcrumb as a field; Escape keeps it.
    const name = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("textbox", {
      name: "Name",
    });
    await expect(name).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(name).toHaveCount(0);
    expect((await readdir(nido.at(folder))).sort()).toEqual(["Untitled", "tickets", "todo.txt"]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("makes a folder from a row's menu in the Explorer, and a file from a card's", async ({
  page,
  nido,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop",
    "Right-clicks a row of the Explorer beside the page",
  );
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "resources/new-from-menus";
  await mkdir(nido.at(folder, "inner"), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "new-from-menus");
    const explorer = page.getByRole("navigation", { name: "Explorer" });

    // In the Explorer, New folder names the folder in a row inside the one right-clicked.
    await explorer.getByRole("button", { name: "new-from-menus", exact: true }).click({
      button: "right",
    });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem").first()).toHaveText("Open in new tab");
    await expect(menu.getByRole("menuitem").nth(1)).toHaveText("New page");
    await menu.getByRole("menuitem", { name: "New folder" }).click();
    const field = explorer.getByRole("textbox", { name: "Name" });
    await expect(field).toBeFocused();
    await field.fill("tickets");
    await field.press("Enter");
    await expect(page).toHaveURL(/tickets/);
    expect((await stat(nido.at(folder, "tickets"))).isDirectory()).toBe(true);

    // On a card in Contents, More actions starts with the New group; New file asks in a dialog.
    await openInExplorer(page, "new-from-menus");
    await page.getByRole("button", { name: "More actions for inner" }).click();
    await expect(page.getByRole("menuitem").first()).toHaveText("New page");
    await page.getByRole("menuitem", { name: "New file" }).click();
    const dialog = page.getByRole("dialog", { name: "New file" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("todo.txt");
    await dialog.getByRole("textbox", { name: "Name" }).press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/todo-txt/);
    expect((await stat(nido.at(folder, "inner", "todo.txt"))).size).toBe(0);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
