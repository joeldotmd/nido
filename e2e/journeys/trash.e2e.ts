import { access, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";
import { expandInExplorer, explorerItem, openInExplorer } from "../support/workspace.js";

test("restores from the Trash, keeps both when the name is taken, and keeps the tab", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "trash-journey";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(nido.at(folder, "first.md"), "# First\n");
    await writeFile(nido.at(folder, "second.md"), "# Second\n");
    for (const name of ["first.md", "second.md"]) {
      const trashed = await page.request.post(`${nido.webUrl}/v1/nests/${nido.personal.id}/trash`, {
        data: { path: `${folder}/${name}` },
      });
      expect(trashed.ok()).toBe(true);
    }

    await page.goto(nido.nestPath);
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    await expect(page).toHaveURL(/\/trash$/);
    const table = page.getByRole("table", { name: "Trash" });
    const row = (name: string) => table.getByRole("row").filter({ hasText: name });
    await expect(row("first.md")).toBeVisible();
    await expect(row("second.md")).toBeVisible();

    await row("first.md").getByRole("button", { name: "Restore first.md", exact: true }).click();
    await expect(page.getByRole("dialog", { name: `Restored ${folder}/first.md` })).toBeVisible();
    await expect(row("first.md")).toHaveCount(0);
    await access(nido.at(folder, "first.md"));

    await writeFile(nido.at(folder, "second.md"), "# A new second\n");
    await row("second.md").getByRole("button", { name: "Restore second.md", exact: true }).click();
    const question = page.getByRole("dialog", { name: "Name already taken" });
    await expect(question).toContainText(`An item named “second.md” already exists in ${folder}.`);
    await question.getByRole("button", { name: "Keep both" }).click();
    await expect(page.getByRole("dialog", { name: /^Restored as / })).toBeVisible();
    await expect(row("second.md")).toHaveCount(0);
    expect((await readdir(nido.at(folder))).some((name) => name.includes("(restored)"))).toBe(true);

    await page.reload();
    await expect(page.getByRole("tab", { name: /Trash/ })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Trash is empty" })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("moves an item to trash from its menu at once, its tab gets the red bar, Undo puts it back, and the open menu answers its keys", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "trash-menu-journey";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(nido.at(folder, "packing-list.md"), "# Packing list\n");
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "packing-list.md");
    await expect(page.getByRole("heading", { name: "Packing list", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move to trash" }).click();
    // No question first: the message says it's done, and the file has left its folder.
    const moved = page.getByRole("dialog", { name: `Moved ${folder}/packing-list.md to trash` });
    await expect(moved).toBeVisible();
    expect(await readdir(nido.at(folder))).toEqual([]);
    // The tab stays on it, read-only, under the red bar.
    const bar = page.getByRole("status", { name: "Trash" });
    await expect(bar).toContainText("This item is in the trash.");

    await moved.getByRole("button", { name: "Undo" }).click();
    await expect(
      page.getByRole("dialog", { name: `Restored ${folder}/packing-list.md` }),
    ).toBeVisible();
    await access(nido.at(folder, "packing-list.md"));
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Packing list", exact: true })).toBeVisible();

    // While the Page's own More actions is open, the keys it shows pick their rows.
    const mac = process.platform === "darwin";
    const menu = page.getByRole("menu");
    // The menu answers keys once focus has moved into it, just after it shows.
    const menuHasFocus = () =>
      expect.poll(() => menu.evaluate((element) => element.contains(document.activeElement)));
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await menuHasFocus().toBe(true);
    await page.keyboard.press(mac ? "Alt+Meta+Backspace" : "Shift+Delete");
    const question = page.getByRole("dialog", { name: "Delete" });
    await expect(question).toContainText("This will permanently delete “packing-list.md”.");
    await expect(menu).toHaveCount(0);
    await question.getByRole("button", { name: "Cancel" }).click();
    await access(nido.at(folder, "packing-list.md"));

    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await menuHasFocus().toBe(true);
    await page.keyboard.press(mac ? "Meta+Backspace" : "Delete");
    await expect(bar).toContainText("This item is in the trash.");
    await expect(menu).toHaveCount(0);
    expect(await readdir(nido.at(folder))).toEqual([]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("moves a focused item to trash on its key, and asks before deleting on the other", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "trash-keys-journey";
  const mac = process.platform === "darwin";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(nido.at(folder, "packing-list.md"), "# Packing list\n");
    await writeFile(nido.at(folder, "budget.md"), "# Budget\n");
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);

    await explorerItem(page, "budget.md").focus();
    await page.keyboard.press(mac ? "Meta+Backspace" : "Delete");
    await expect(
      page.getByRole("dialog", { name: `Moved ${folder}/budget.md to trash` }),
    ).toBeVisible();
    expect(await readdir(nido.at(folder))).toEqual(["packing-list.md"]);
    // Focus goes to the item after it.
    await expect(explorerItem(page, "packing-list.md")).toBeFocused();

    await page.keyboard.press(mac ? "Alt+Meta+Backspace" : "Shift+Delete");
    const question = page.getByRole("dialog", { name: "Delete" });
    await expect(question).toContainText("This will permanently delete “packing-list.md”.");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(explorerItem(page, "packing-list.md")).toBeFocused();
    expect(await readdir(nido.at(folder))).toEqual(["packing-list.md"]);

    await page.keyboard.press(mac ? "Alt+Meta+Backspace" : "Shift+Delete");
    await question.getByRole("button", { name: "Delete" }).click();
    await expect(
      page.getByRole("dialog", { name: `Deleted ${folder}/packing-list.md` }),
    ).toBeVisible();
    expect(await readdir(nido.at(folder))).toEqual([]);
    // Nothing is left beside it, so focus goes to the row before it: its folder.
    await expect(explorerItem(page, folder)).toBeFocused();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("opens the Trash from the Pages list on Pages, and its switch shows every list", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "trash-pages-journey";
  await mkdir(nido.at(folder), { recursive: true });
  const trashUrl = `${nido.webUrl}/v1/nests/${nido.personal.id}/trash`;
  const entries: string[] = [];
  try {
    await writeFile(nido.at(folder, "trip-plan.md"), "# Trip plan\n");
    await writeFile(nido.at(folder, "ticket.txt"), "ticket\n");
    for (const name of ["trip-plan.md", "ticket.txt"]) {
      const trashed = await page.request.post(trashUrl, { data: { path: `${folder}/${name}` } });
      expect(trashed.ok()).toBe(true);
      const { entry }: { entry?: { id?: unknown } } = await trashed.json();
      if (typeof entry?.id !== "string") throw new Error("No trash entry ID.");
      entries.push(entry.id);
    }

    await page.goto(nido.nestPath);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Pages" })
      .click();
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    await expect(page).toHaveURL(/\/trash\?show=pages$/);
    const table = page.getByRole("table", { name: "Trash" });
    const row = (name: string) => table.getByRole("row").filter({ hasText: name });
    await expect(row("trip-plan.md")).toBeVisible();
    await expect(row("ticket.txt")).toHaveCount(0);

    await page
      .getByRole("group", { name: "Filter trashed items" })
      .getByRole("button", { name: "All", exact: true })
      .click();
    await expect(row("ticket.txt")).toBeVisible();
    await expect(row("trip-plan.md")).toBeVisible();
  } finally {
    for (const id of entries) {
      await page.request.delete(`${trashUrl}/${id}`, { data: { confirmed: true } });
    }
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("deletes an item for good after asking, closes its tab, and empties the trash", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "delete-journey";
  await mkdir(nido.at(folder, "receipts"), { recursive: true });
  try {
    await writeFile(nido.at(folder, "boarding-pass.md"), "# Boarding pass\n");
    await writeFile(nido.at(folder, "receipts", "march.md"), "# March\n");
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "boarding-pass.md");
    await expect(page.getByRole("tab", { name: /boarding-pass/ })).toBeVisible();

    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const question = page.getByRole("dialog", { name: "Delete" });
    await expect(question).toContainText("This will permanently delete “boarding-pass.md”.");
    await question.getByRole("button", { name: "Delete" }).click();
    await expect(
      page.getByRole("dialog", { name: `Deleted ${folder}/boarding-pass.md` }),
    ).toBeVisible();
    expect(await readdir(nido.at(folder))).toEqual(["receipts"]);
    await expect(page.getByRole("tab", { name: /boarding-pass/ })).toHaveCount(0);

    const trashed = await page.request.post(`${nido.webUrl}/v1/nests/${nido.personal.id}/trash`, {
      data: { path: `${folder}/receipts` },
    });
    expect(trashed.ok()).toBe(true);
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    const table = page.getByRole("table", { name: "Trash" });
    await expect(table.getByRole("row").filter({ hasText: "receipts" })).toBeVisible();
    await page.getByRole("button", { name: "Empty trash" }).click();
    const empty = page.getByRole("dialog", { name: "Empty trash" });
    await expect(empty).toContainText("in the trash.");
    await empty.getByRole("button", { name: "Empty trash" }).click();
    await expect(
      page.getByRole("dialog", { name: /^Deleted \d+ items? from the trash$/ }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Trash is empty" })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
