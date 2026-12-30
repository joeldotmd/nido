import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

test("moves a Page to another folder from its menu, and a link to it still opens it", async ({
  page,
  nido,
}) => {
  await mkdir(nido.at("move-archive"), { recursive: true });
  await writeFile(nido.at("resources/move-target.md"), "# Move target\n");
  await writeFile(
    nido.at("resources/move-linker.md"),
    "# Move linker\n\nSee [the target](move-target.md).\n",
  );
  // The worker's Home is shared: this leaves it as it found it, so the Explorer's rows stay where
  // the journeys after this one expect them.
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, "resources", "move-target.md");
    await expect(page.getByRole("heading", { name: "Move target", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Move", exact: true });
    const destination = dialog.getByRole("list", { name: "Destination" });
    // It opens at the item's folder.
    await expect(
      destination.getByRole("button", { name: "resources", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await destination.getByRole("button", { name: "move-archive", exact: true }).click();
    await dialog.getByRole("button", { name: "Move", exact: true }).click();

    // The toast, which is a dialog of its own, and only that one.
    await expect(
      page.getByRole("dialog", {
        name: "Moved resources/move-target.md to move-archive/move-target.md",
      }),
    ).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: /^Moved from/ })).toHaveCount(0);

    // The open page should follow both Undo and Redo without showing a second move message.
    const moved = page.getByRole("dialog", {
      name: "Moved resources/move-target.md to move-archive/move-target.md",
    });
    await moved.getByRole("button", { name: "Undo" }).click();
    const undone = page.getByRole("dialog", {
      name: "Moved move-archive/move-target.md to resources/move-target.md",
    });
    await expect(undone).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Move target", exact: true })).toBeVisible();
    expect(await readFile(nido.at("resources/move-linker.md"), "utf8")).toContain(
      "[the target](move-target.md)",
    );
    await undone.getByRole("button", { name: "Redo" }).click();
    await expect(moved.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "move-archive" })).toBeVisible();
    expect(await readFile(nido.at("resources/move-linker.md"), "utf8")).toContain(
      "[the target](../move-archive/move-target.md)",
    );

    await openInExplorer(page, "resources", "move-linker.md");
    await page.getByRole("link", { name: "the target" }).click();
    await expect(page.getByRole("heading", { name: "Move target", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "move-archive" })).toBeVisible();
  } finally {
    await rm(nido.at("move-archive"), { recursive: true, force: true });
    await rm(nido.at("resources/move-target.md"), { force: true });
    await rm(nido.at("resources/move-linker.md"), { force: true });
  }
});

test("finds a folder by name in the Move dialog and moves the file there with Enter", async ({
  page,
  nido,
}) => {
  const folder = "move-search-journey";
  await mkdir(nido.at(folder, "deep/quarterly-reports"), { recursive: true });
  await writeFile(nido.at(folder, "quarterly-reports.md"), "# One file\n");
  await writeFile(nido.at(folder, "budget.txt"), "budget\n");
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "budget.txt");
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Move", exact: true });
    const search = dialog.getByRole("textbox", { name: "Search pages and folders" });
    await search.fill("quarterly");
    // The page with the same name is a single file, so it can't contain the moved item.
    const found = dialog.getByRole("listbox", { name: "Destination" }).getByRole("option");
    await expect(found).toHaveCount(1);
    await expect(found).toContainText(`${folder}/deep`);
    await expect(dialog.getByRole("button", { name: "Move", exact: true })).toBeEnabled();
    await search.press("Enter");

    await expect(
      page.getByRole("dialog", {
        name: `Moved ${folder}/budget.txt to ${folder}/deep/quarterly-reports/budget.txt`,
      }),
    ).toBeVisible();
    expect(await readFile(nido.at(folder, "deep/quarterly-reports/budget.txt"), "utf8")).toBe(
      "budget\n",
    );
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("asks when the moved item's name exists, and Replace sends the other item to trash", async ({
  page,
  nido,
}) => {
  // Its own folders: the worker's Home is shared with the other journeys.
  const folder = "move-taken-journey";
  const trash = `${nido.webUrl}/v1/nests/${nido.personal.id}/trash`;
  const trashEntries = async (): Promise<{ id: string; path: string | null }[]> =>
    (await (await page.request.get(trash)).json()).entries;
  await mkdir(nido.at(folder, "drafts"), { recursive: true });
  await mkdir(nido.at(folder, "final"), { recursive: true });
  await writeFile(nido.at(folder, "drafts/budget.txt"), "new budget\n");
  await writeFile(nido.at(folder, "final/budget.txt"), "old budget\n");
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "drafts", "budget.txt");
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Move", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Move", exact: true });
    const destination = dialog.getByRole("list", { name: "Destination" });
    await destination.getByRole("button", { name: "final", exact: true }).click();
    await dialog.getByRole("button", { name: "Move", exact: true }).click();

    const question = page.getByRole("dialog", { name: "Name already taken" });
    await expect(question).toContainText(
      `An item named “budget.txt” already exists in ${folder}/final.`,
    );
    await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
    await question.getByRole("button", { name: "Replace" }).click();

    await expect(
      page.getByRole("dialog", {
        name: `Moved ${folder}/drafts/budget.txt to ${folder}/final/budget.txt`,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog", { name: `Moved ${folder}/final/budget.txt to trash` }),
    ).toBeVisible();
    expect(await readFile(nido.at(folder, "final/budget.txt"), "utf8")).toBe("new budget\n");
    expect((await trashEntries()).map((entry) => entry.path)).toContain(
      `${folder}/final/budget.txt`,
    );
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
    // Leaves the trash as it found it, for the Trash journeys on the same Home.
    for (const entry of await trashEntries()) {
      if (!entry.path?.startsWith(`${folder}/`)) continue;
      await page.request.delete(`${trash}/${entry.id}`, { data: { confirmed: true } });
    }
  }
});
