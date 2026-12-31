import { access, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import {
  expandInExplorer,
  explorerItem,
  openInExplorer,
  openSidebar,
  settled,
  touchDown,
} from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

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

test("updates a link when a page moves in the sidebar and restores both the page and the link on Undo", async ({
  page,
  nido,
}) => {
  const folder = "drop-journey";
  await mkdir(nido.at(folder, "from"), { recursive: true });
  await mkdir(nido.at(folder, "into"), { recursive: true });
  await writeFile(nido.at(folder, "from/dropped.md"), "# Dropped\n");
  await writeFile(nido.at(folder, "linker.md"), "See [the page](from/dropped.md).\n");
  const linker = () => readFile(nido.at(folder, "linker.md"), "utf8");
  const row = explorerItem(page, "dropped.md");
  const tinted = page.locator(".nido-just-uploaded");
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "from", "dropped.md");
    await expect(page.getByRole("heading", { name: "Dropped", exact: true })).toBeVisible();

    const from = await middleOf(row);
    const into = await middleOf(explorerItem(page, "into"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(into.x, into.y, { steps: 6 });
    await expect(page.locator(".nido-drop-target")).toBeVisible();
    await page.mouse.up();

    const moved = page.getByRole("dialog", {
      name: `Moved ${folder}/from/dropped.md to ${folder}/into/dropped.md`,
    });
    await expect(moved).toBeVisible();
    // The page should stay open and its row should regain focus in the destination folder.
    await expect(tinted).toBeVisible();
    await expect(row).toBeFocused();
    await expect(page.getByRole("heading", { name: "Dropped", exact: true })).toBeVisible();
    expect(await readFile(nido.at(folder, "into/dropped.md"), "utf8")).toContain("# Dropped");
    expect(await linker()).toContain("[the page](into/dropped.md)");

    await moved.getByRole("button", { name: "Undo" }).click();
    await expect(
      page.getByRole("dialog", {
        name: `Moved ${folder}/into/dropped.md to ${folder}/from/dropped.md`,
      }),
    ).toBeVisible();
    expect(await readFile(nido.at(folder, "from/dropped.md"), "utf8")).toContain("# Dropped");
    expect(await linker()).toContain("[the page](from/dropped.md)");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("drops a page on Trash and checks that Undo restores the file at its original path", async ({
  page,
  nido,
}) => {
  const folder = "drop-on-trash";
  await mkdir(nido.at(folder), { recursive: true });
  const file = nido.at(folder, "dropped.md");
  await writeFile(file, "# Dropped\n");
  const inPlace = () =>
    access(file).then(
      () => true,
      () => false,
    );

  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    const row = explorerItem(page, "dropped.md");
    const trash = page.getByRole("button", { name: "Trash", exact: true });
    const from = await middleOf(row);
    const onTrash = await middleOf(trash);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(onTrash.x, onTrash.y, { steps: 6 });
    await expect(page.locator(".nido-drop-target").filter({ has: trash })).toBeVisible();
    await page.mouse.up();

    const moved = page.getByRole("dialog", { name: `Moved ${folder}/dropped.md to trash` });
    await expect(moved).toBeVisible();
    await expect(row).toHaveCount(0);
    expect(await inPlace()).toBe(false);

    await moved.getByRole("button", { name: "Undo" }).click();
    await expect(row).toBeVisible();
    expect(await inPlace()).toBe(true);

    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(moved).toBeVisible();
    expect(await inPlace()).toBe(false);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(row).toBeVisible();
    expect(await inPlace()).toBe(true);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("undoes and redoes a move with the keyboard", async ({ page, nido }) => {
  const folder = "undo-move-keys";
  const written = (path: string) => readFile(nido.at(folder, path), "utf8").catch(() => null);
  await mkdir(nido.at(folder, "from"), { recursive: true });
  await mkdir(nido.at(folder, "into"), { recursive: true });
  await writeFile(nido.at(folder, "from/budget.txt"), "budget\n");
  const row = explorerItem(page, "budget.txt");
  const says = (name: string) => expect(page.getByRole("dialog", { name })).toBeVisible();
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder, "from");
    const from = await middleOf(row);
    const into = await middleOf(explorerItem(page, "into"));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(into.x, into.y, { steps: 6 });
    await expect(page.locator(".nido-drop-target")).toBeVisible();
    await page.mouse.up();
    await says(`Moved ${folder}/from/budget.txt to ${folder}/into/budget.txt`);

    await page.keyboard.press("ControlOrMeta+z");
    await says(`Moved ${folder}/into/budget.txt to ${folder}/from/budget.txt`);
    expect(await written("from/budget.txt")).toBe("budget\n");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await says(`Moved ${folder}/from/budget.txt to ${folder}/into/budget.txt`);
    expect(await written("into/budget.txt")).toBe("budget\n");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("undoes and redoes the saved title from Explorer and leaves it unchanged when Undo runs in the editor", async ({
  page,
  nido,
}) => {
  const folder = "undo-title-keys";
  const written = (name: string) =>
    readFile(nido.at(folder, name, "page.md"), "utf8").catch(() => null);
  await mkdir(nido.at(folder, "draft-plan"), { recursive: true });
  await writeFile(
    nido.at(folder, "draft-plan/page.md"),
    "---\ntitle: Draft plan\n---\n\nFirst line.\n",
  );
  const says = (name: string) => expect(page.getByRole("dialog", { name })).toBeVisible();
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder, "draft-plan");
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue("Draft plan");
    await title.fill("Trip to Porto");
    await title.press("Enter");
    await expect.poll(() => written("trip-to-porto")).toContain("title: Trip to Porto");

    // Undo in the page editor must leave the saved title alone.
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(title).toHaveValue("Trip to Porto");

    await explorerItem(page, "trip-to-porto").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await says("Renamed “Trip to Porto” to “Draft plan”");
    await expect(title).toHaveValue("Draft plan");
    expect(await written("draft-plan")).toContain("title: Draft plan");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await says("Renamed “Draft plan” to “Trip to Porto”");
    await expect(title).toHaveValue("Trip to Porto");
    expect(await written("trip-to-porto")).toContain("title: Trip to Porto");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("uses the keyboard to redo and undo a move to trash after clicking Undo in the toast", async ({
  page,
  nido,
}) => {
  const folder = "undo-trash-keys";
  const isThere = () =>
    readFile(nido.at(folder, "receipt.md")).then(
      () => true,
      () => false,
    );
  await mkdir(nido.at(folder), { recursive: true });
  await writeFile(nido.at(folder, "receipt.md"), "# Receipt\n");
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    await explorerItem(page, "receipt.md").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move to trash" }).click();
    const trashed = page.getByRole("dialog", { name: `Moved ${folder}/receipt.md to trash` });
    const restored = page.getByRole("dialog", { name: `Restored ${folder}/receipt.md` });
    await trashed.getByRole("button", { name: "Undo" }).click();
    await expect(restored).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(trashed).toBeVisible();
    expect(await isThere()).toBe(false);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(restored).toBeVisible();
    expect(await isThere()).toBe(true);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("moves one project into another, then moves it to the top of the Nest when dropped below the last row", async ({
  page,
  nido,
}) => {
  const folder = "drag-project-journey";
  const projects = {
    garden: "01937a4e-5b6c-7d8e-9f01-2345678901a1",
    house: "01937a4e-5b6c-7d8e-9f01-2345678901a2",
  };
  for (const [name, id] of Object.entries(projects)) {
    await mkdir(nido.at(folder, name), { recursive: true });
    await writeFile(
      nido.at(folder, name, "page.md"),
      `---\ntitle: Drag journey ${name}\nnido:\n  schema: nido.page.v1\n  id: ${id}\n  role: project\n---\nText.\n`,
    );
  }
  const list = page.getByRole("navigation", { name: "Projects" });
  const project = (name: string) =>
    list.getByRole("button", { name: `Drag journey ${name}`, exact: true });
  const lit = page.locator(".nido-drop-target");
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await expect(lit).toBeVisible();
    await page.mouse.up();
  };
  try {
    await page.goto(nido.nestPath);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Projects" })
      .click();
    // Filter out projects from other journeys so there’s room to drop below the last row.
    await page.getByRole("textbox", { name: "Search projects" }).fill("drag journey");
    await expect(project("garden")).toBeVisible();

    await drag(await middleOf(project("garden")), await middleOf(project("house")));
    await expect(
      page.getByRole("dialog", {
        name: `Moved ${folder}/garden to ${folder}/house/garden`,
      }),
    ).toBeVisible();
    await expect(list.locator(".nido-just-uploaded")).toContainText("Drag journey garden");
    await access(nido.at(folder, "house/garden/page.md"));

    const box = (await list.boundingBox())!;
    const below = { x: box.x + box.width / 2, y: box.y + box.height - 60 };
    await drag(await middleOf(project("garden")), below);
    await expect(
      page.getByRole("dialog", { name: `Moved ${folder}/house/garden to garden` }),
    ).toBeVisible();
    await access(nido.at("garden/page.md"));
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
    await rm(nido.at("garden"), { recursive: true, force: true });
  }
});

test("moves files within Contents and between Contents and Explorer in both directions", async ({
  page,
  nido,
}) => {
  const folder = "drag-contents-journey";
  await mkdir(nido.at(folder, "into"), { recursive: true });
  for (const name of ["card.md", "row.md", "across.md"]) {
    await writeFile(nido.at(folder, name), `# ${name}\n`);
  }
  const contents = page.locator("#workspace-tabpanel");
  const item = (name: string) => contents.getByRole("link", { name, exact: true });
  const toast = (from: string, to: string) =>
    page.getByRole("dialog", { name: `Moved ${folder}/${from} to ${folder}/${to}` });
  const target = page.getByText(/^Move to “/);
  const pick = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
  };
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    await item(folder).click();
    await expect(page.getByRole("heading", { name: folder })).toBeVisible();
    // The heading can appear while the folder still has a temporary address.
    await expect(page).toHaveURL(new RegExp(`${nido.nestPath}/d/${folder}-`));
    const address = page.url();

    // A drop back on its own card neither moves nor opens the item.
    const own = await middleOf(item("card.md"));
    await pick(own, { x: own.x + 30, y: own.y });
    await expect(page.locator("[data-drag-label]")).toHaveText("card.md");
    await expect(target).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator("[data-drag-label]")).toHaveCount(0);

    await pick(await middleOf(item("card.md")), await middleOf(item("into")));
    await expect(target).toHaveText("Move to “into”");
    await page.mouse.up();
    await expect(toast("card.md", "into/card.md")).toBeVisible();
    await expect(item("card.md")).toHaveCount(0);
    // Explorer opens the folder and highlights the item there.
    const explorer = page.getByRole("navigation", { name: "Explorer" });
    await expect(explorer.locator(".nido-just-uploaded")).toContainText("card.md");

    // Drop the file between cards to move it back into the open folder.
    const box = (await contents.boundingBox())!;
    await pick(await middleOf(explorerItem(page, "card.md")), {
      x: box.x + box.width / 2,
      y: box.y + box.height - 120,
    });
    await expect(target).toHaveText(`Move to “${folder}”`);
    await page.mouse.up();
    await expect(toast("into/card.md", "card.md")).toBeVisible();
    await expect(item("card.md")).toBeVisible();

    await pick(await middleOf(item("across.md")), await middleOf(explorerItem(page, "into")));
    await expect(explorer.locator(".nido-drop-target").first()).toBeVisible();
    await expect(target).toHaveCount(0);
    await page.mouse.up();
    await expect(toast("across.md", "into/across.md")).toBeVisible();

    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(contents.getByRole("table")).toBeVisible();
    await pick(await middleOf(item("row.md")), await middleOf(item("into")));
    await expect(target).toHaveText("Move to “into”");
    await page.mouse.up();
    await expect(toast("row.md", "into/row.md")).toBeVisible();
    await access(nido.at(folder, "into/row.md"));
    expect(page.url()).toBe(address);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("copies a page twice in its own folder, then undoes and redoes the second copy", async ({
  page,
  nido,
}) => {
  const folder = "drag-copy-journey";
  const id = "01937a4e-5b6c-7d8e-9f01-2345678901b1";
  const original = `---\ntitle: Trip plan\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n\nText.\n`;
  await mkdir(nido.at(folder, "trip-plan"), { recursive: true });
  await mkdir(nido.at(folder, "into"), { recursive: true });
  await writeFile(nido.at(folder, "trip-plan/page.md"), original);
  const text = (...path: string[]) => readFile(nido.at(folder, ...path, "page.md"), "utf8");
  const isThere = (name: string) =>
    access(nido.at(folder, name)).then(
      () => true,
      () => false,
    );
  const copied = (to: string) =>
    page.getByRole("dialog", {
      name: `Copied ${folder}/trip-plan to ${folder}/${to}`,
      exact: true,
    });
  const copyRow = async (onto: string) => {
    // After `into` expands, the copy appears before the original. Pick the last matching row to
    // drag the original again.
    const from = await middleOf(explorerItem(page, "trip-plan").last());
    const to = await middleOf(explorerItem(page, onto));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.keyboard.down("Alt");
    await expect(page.locator("html")).toHaveAttribute("data-item-drag", "copies");
    await page.mouse.up();
    await page.keyboard.up("Alt");
  };
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    // Start the second drag without waiting for the first copy to finish.
    await copyRow(folder);
    await copyRow(folder);
    await expect(copied("trip-plan (3)")).toBeVisible();
    await expect(copied("trip-plan (2)").getByRole("button", { name: "Undo" })).toBeAttached();
    await expect(page.locator(".nido-just-uploaded", { hasText: "trip-plan (3)" })).toBeVisible();
    await expect(explorerItem(page, "trip-plan (2)")).toBeVisible();
    expect(await text("trip-plan")).toBe(original);
    expect(await text("trip-plan (2)")).toContain("title: Trip plan (2)");
    expect(await text("trip-plan (2)")).not.toContain(id);

    await copied("trip-plan (3)").getByRole("button", { name: "Undo" }).click();
    const trashed = page.getByRole("dialog", { name: `Moved ${folder}/trip-plan (3) to trash` });
    await expect(trashed).toBeVisible();
    await expect(explorerItem(page, "trip-plan (3)")).toHaveCount(0);
    expect(await isThere("trip-plan (3)")).toBe(false);
    await explorerItem(page, "trip-plan").focus();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(copied("trip-plan (3)")).toBeVisible();
    expect(await isThere("trip-plan (3)")).toBe(true);

    await copyRow("into");
    await expect(copied("into/trip-plan")).toBeVisible();
    // The first copy took the name. Choose Keep both to give the second copy a number.
    await copyRow("into");
    await page.getByRole("dialog", { name: "Name already taken" }).getByText("Keep both").click();
    await expect(copied("into/trip-plan (2)")).toBeVisible();
    expect(await text("trip-plan")).toBe(original);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("copies a file within Contents and a project from Projects into Contents", async ({
  page,
  nido,
}) => {
  const folder = "drag-copy-lists";
  await mkdir(nido.at(folder, "garden"), { recursive: true });
  await writeFile(nido.at(folder, "notes.md"), "# Notes\n");
  await writeFile(
    nido.at(folder, "garden/page.md"),
    "---\ntitle: Copy journey garden\nnido:\n  schema: nido.page.v1\n  id: 01937a4e-5b6c-7d8e-9f01-2345678901b2\n  role: project\n---\nText.\n",
  );
  const contents = page.locator("#workspace-tabpanel");
  const says = (from: string, to: string) =>
    expect(
      page.getByRole("dialog", {
        name: `Copied ${folder}/${from} to ${folder}/${to}`,
        exact: true,
      }),
    ).toBeVisible();
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder);
    const card = contents.getByRole("link", { name: "notes.md", exact: true });
    const from = await middleOf(card);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.keyboard.down("Alt");
    // Drop the file on its own card to copy it into the current folder without opening the file.
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
    await expect(page.getByText(`Copy to “${folder}”`)).toBeVisible();
    const address = page.url();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await says("notes.md", "notes (2).md");
    await expect(contents.getByRole("link", { name: "notes (2).md", exact: true })).toBeVisible();
    expect(page.url()).toBe(address);

    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Projects" })
      .click();
    await page.getByRole("textbox", { name: "Search projects" }).fill("copy journey");
    const list = page.getByRole("navigation", { name: "Projects" });
    const project = list.getByRole("button", { name: "Copy journey garden", exact: true });
    const at = await middleOf(project);
    const area = await middleOf(contents);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.keyboard.down("Alt");
    await page.mouse.move(area.x, area.y + 150, { steps: 6 });
    await expect(page.getByText(`Copy to “${folder}”`)).toBeVisible();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await says("garden", "garden (2)");
    await expect(
      list.getByRole("button", { name: "Copy journey garden (2)", exact: true }),
    ).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

/**
 * Create `budget.txt` and `flights.txt` in `folder` and return helpers for selecting and dragging
 * them together.
 */
async function twoFiles(page: Page, nido: { at(...path: string[]): string }, folder: string) {
  const files = ["budget.txt", "flights.txt"];
  await mkdir(nido.at(folder, "into"), { recursive: true });
  for (const file of files) await writeFile(nido.at(folder, file), `${file}\n`);
  return {
    files,
    filesIn: async (...path: string[]) =>
      (await readdir(nido.at(folder, ...path))).filter((name) => name.endsWith(".txt")).sort(),
    says: (name: string) => page.getByRole("dialog", { name, exact: true }),
    select: async () => {
      for (const file of files) {
        await explorerItem(page, file).click({ modifiers: ["ControlOrMeta"] });
      }
      await expect(page.getByText("2 selected")).toBeVisible();
    },
    dragTo: async (row: Locator, alt = false) => {
      const from = await middleOf(explorerItem(page, "flights.txt"));
      const to = await middleOf(row);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 6 });
      if (alt) await page.keyboard.down("Alt");
      const drag = alt ? "copies" : "takes";
      await expect(page.locator("html")).toHaveAttribute("data-item-drag", drag);
      await expect(page.locator("[data-drag-label]")).toHaveText("2 items");
      await page.mouse.up();
      if (alt) await page.keyboard.up("Alt");
    },
  };
}

test("undoes both copies in one step, then moves the originals and undoes both moves in one step", async ({
  page,
  nido,
}) => {
  const folder = "drag-several-journey";
  const { files, filesIn, says, select, dragTo } = await twoFiles(page, nido, folder);
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    const address = page.url();
    await select();
    // Copy both files into their own folder so each copy gets a numbered name.
    await dragTo(explorerItem(page, folder), true);
    const copied = says(`Copied 2 items to ${folder}`);
    await expect(copied).toBeVisible();
    await expect(page.locator(".nido-just-uploaded")).toHaveCount(2);
    expect(await filesIn()).toEqual([
      "budget (2).txt",
      "budget.txt",
      "flights (2).txt",
      "flights.txt",
    ]);
    await copied.getByRole("button", { name: "Undo" }).click();
    await expect(says("Moved 2 copies to trash")).toBeVisible();
    expect(await filesIn()).toEqual(files);

    // The originals stay selected after a copy.
    await expect(page.getByText("2 selected")).toBeVisible();
    await dragTo(explorerItem(page, "into"));
    const moved = says(`Moved 2 items to ${folder}/into`);
    await expect(moved).toBeVisible();
    expect(await filesIn("into")).toEqual(files);
    await moved.getByRole("button", { name: "Undo" }).click();
    await expect(says(`Moved 2 items to ${folder}`)).toBeVisible();
    expect(await filesIn()).toEqual(files);
    expect(page.url()).toBe(address);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("drags two selected files onto Trash and restores both with one Undo", async ({
  page,
  nido,
}) => {
  const folder = "drag-several-to-trash";
  const { files, filesIn, says, select, dragTo } = await twoFiles(page, nido, folder);
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    await select();
    await dragTo(page.getByRole("button", { name: "Trash", exact: true }));
    await expect(says("Moved 2 items to trash")).toBeVisible();
    expect(await filesIn()).toEqual([]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(says("Restored 2 items")).toBeVisible();
    expect(await filesIn()).toEqual(files);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("keeps the same highlight color when the pointer is over the row", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await explorerItem(page, "areas").hover();
  // The highlight lasts only 2s. Apply the class directly to both rows so the timer can’t expire
  // before we compare their colors.
  const [hovered, other] = await Promise.all(
    ["areas", "archive"].map((name) =>
      explorerItem(page, name).evaluate((button) => {
        const row = button.closest(".nido-focus-row")!;
        row.classList.add("nido-just-uploaded");
        for (const fade of row.getAnimations()) fade.finish();
        const shown = getComputedStyle(row).backgroundColor;
        return { shown, isHovered: row.matches(":hover") };
      }),
    ),
  );
  expect([hovered?.isHovered, other?.isHovered]).toEqual([true, false]);
  expect(hovered?.shown).toBe(other?.shown);
});

test("moves a file into a folder by touch in Contents", layout, async ({ page, nido }) => {
  const folder = "touch-contents-journey";
  await mkdir(nido.at(folder, "into"), { recursive: true });
  await writeFile(nido.at(folder, "dropped.md"), "# Dropped\n");
  const contents = page.locator("#workspace-tabpanel");
  const item = (name: string) => contents.getByRole("link", { name, exact: true });
  try {
    await page.goto(nido.nestPath);
    await item(folder).click();
    await expect(item("dropped.md")).toBeVisible();
    await settled(page);
    // Measure the cards before opening the menu because role queries can’t find them while it’s
    // open.
    const from = await middleOf(item("dropped.md"));
    const into = await middleOf(item("into"));
    const menu = page.getByRole("menu", { name: "Actions for dropped.md" });
    const finger = await touchDown(page, from);
    await expect(menu).toBeVisible();
    await finger.moveTo(into);
    await expect(menu).toHaveCount(0);
    await expect(page.getByText("Move to “into”")).toBeVisible();
    await finger.lift();
    await expect(
      page.getByRole("dialog", {
        name: `Moved ${folder}/dropped.md to ${folder}/into/dropped.md`,
      }),
    ).toBeVisible();
    await expect(item("dropped.md")).toHaveCount(0);
    await access(nido.at(folder, "into/dropped.md"));
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("undoes a move with Replace, then restores three files from trash with one keyboard shortcut", async ({
  page,
  nido,
}) => {
  const folder = "several-items";
  const files = ["budget.txt", "flights.txt", "hotels.txt"];
  const inFolder = async (name: string) =>
    (await readdir(nido.at(folder, name))).filter((file) => files.includes(file)).sort();
  await mkdir(nido.at(folder, "from"), { recursive: true });
  await mkdir(nido.at(folder, "into"), { recursive: true });
  for (const file of files) await writeFile(nido.at(folder, "from", file), `${file}\n`);
  // The name is already taken in the destination folder.
  await writeFile(nido.at(folder, "into/flights.txt"), "older flights\n");
  const says = (name: string) => page.getByRole("dialog", { name });
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder, "from");
    const address = page.url();
    await explorerItem(page, "budget.txt").click({ modifiers: ["ControlOrMeta"] });
    await explorerItem(page, "hotels.txt").click({ modifiers: ["Shift"] });
    await expect(page.getByText("3 selected")).toBeVisible();
    expect(page.url()).toBe(address);

    await explorerItem(page, "flights.txt").click({ button: "right" });
    await page
      .getByRole("menu", { name: "3 items" })
      .getByRole("menuitem", { name: "Move" })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "Move", exact: true });
    await dialog.getByRole("button", { name: "into", exact: true }).click();
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    // Only one name conflicts, so the dialog omits the checkbox.
    const question = page.getByRole("dialog", { name: "Name already taken" });
    await expect(question.getByRole("button", { name: "Replace" })).toBeVisible();
    await expect(question.getByRole("checkbox")).toHaveCount(0);
    await question.getByRole("button", { name: "Replace" }).click();
    const moved = says(`Moved 3 items to ${folder}/into`);
    await expect(moved).toBeVisible();
    expect(await inFolder("into")).toEqual(files);
    expect(await inFolder("from")).toEqual([]);
    await moved.getByRole("button", { name: "Undo" }).click();
    await expect(says(`Moved 3 items to ${folder}/from`)).toBeVisible();
    expect(await inFolder("from")).toEqual(files);
    expect(await readFile(nido.at(folder, "into/flights.txt"), "utf8")).toBe("older flights\n");

    await explorerItem(page, "budget.txt").click({ modifiers: ["ControlOrMeta"] });
    await explorerItem(page, "hotels.txt").click({ modifiers: ["Shift"] });
    await page.keyboard.press("Delete");
    await expect(says("Moved 3 items to trash")).toBeVisible();
    expect(await inFolder("from")).toEqual([]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(says("Restored 3 items")).toBeVisible();
    expect(await inFolder("from")).toEqual(files);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("scrolls during a drag and opens nothing on cancellation or a drop on the source row", async ({
  page,
  nido,
}) => {
  const folder = "drag-journey";
  const names = Array.from({ length: 30 }, (_, index) => `spot-${String(index).padStart(2, "0")}`);
  for (const name of ["dragged", ...names]) {
    await mkdir(nido.at(folder, name), { recursive: true });
  }
  const explorer = page.getByRole("navigation", { name: "Explorer" });
  const label = page.locator("[data-drag-label]");
  const lit = explorer.locator(".nido-drop-target");
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, folder);
    const row = explorerItem(page, "dragged");
    await row.scrollIntoViewIfNeeded();
    const address = page.url();
    const { x, y } = await middleOf(row);

    // Test two ways to end a drag without moving the item. Drop it on its own row in the first pass
    // and press Escape in the second.
    for (const stop of [() => Promise.resolve(), () => page.keyboard.press("Escape")]) {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 20, y + 40, { steps: 4 });
      await expect(label).toHaveText("dragged");
      await expect(lit).toBeVisible();
      await page.mouse.move(x, y, { steps: 4 });
      await expect(lit).toHaveCount(0);
      await stop();
      await page.mouse.up();
      await expect(label).toHaveCount(0);
    }
    expect(page.url()).toBe(address);

    // Hold the pointer near the bottom until the list scrolls the source row out of view.
    const box = (await explorer.boundingBox())!;
    const edge = { x: box.x + box.width / 2, y: box.y + box.height - 2 };
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(edge.x, edge.y, { steps: 8 });
    await expect(row).toHaveCount(0);
    await expect(label).toHaveText("dragged");
    // After scrolling, the highlight should follow the pointer onto a newly visible row.
    await page.mouse.move(edge.x, box.y + box.height / 2, { steps: 4 });
    await expect
      .poll(async () => {
        const band = await lit.boundingBox();
        const middle = box.y + box.height / 2;
        return band !== null && band.y <= middle && middle <= band.y + band.height;
      })
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(lit).toHaveCount(0);
    await page.mouse.up();
    expect(page.url()).toBe(address);

    // Simulate dragging a file from the computer near the top edge to scroll back up.
    const files = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["text"], "file.txt"));
      return transfer;
    });
    const over = { dataTransfer: files, clientX: edge.x, clientY: box.y + 6 };
    const before = await explorer.evaluate((element) => element.scrollTop);
    await explorer.dispatchEvent("dragenter", over);
    await explorer.dispatchEvent("dragover", over);
    await expect
      .poll(() => explorer.evaluate((element) => element.scrollTop))
      .toBeLessThan(before / 2);
    await explorer.dispatchEvent("dragleave", over);
    await expect(lit).toHaveCount(0);

    // The next click should still open the folder after a drag is canceled.
    await row.scrollIntoViewIfNeeded();
    await row.click();
    await expect(page.getByRole("heading", { name: "dragged" })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test(
  "scrolls on a swipe, opens the menu on a long press, and moves a page on drop",
  layout,
  async ({ page, nido }) => {
    const folder = "touch-drag-journey";
    await mkdir(nido.at(folder, "into"), { recursive: true });
    await writeFile(nido.at(folder, "dropped.md"), "# Dropped\n");
    // Add enough rows to make the list scroll at every screen size.
    for (let index = 0; index < 40; index += 1) {
      await writeFile(nido.at(folder, `row-${String(index).padStart(2, "0")}.txt`), "");
    }
    const explorer = page.getByRole("navigation", { name: "Explorer" });
    const row = explorerItem(page, "dropped.md");
    const menu = page.getByRole("menu", { name: "Actions for dropped.md" });
    const label = page.locator("[data-drag-label]");
    const scrolled = () => explorer.evaluate((element) => element.scrollTop);
    try {
      await page.goto(nido.nestPath);
      await openSidebar(page);
      await expandInExplorer(page, folder);
      await row.scrollIntoViewIfNeeded();
      await settled(page);

      const before = await scrolled();
      const start = await middleOf(row);
      const swipe = await touchDown(page, start);
      await swipe.moveTo({ x: start.x, y: start.y - 150 });
      await swipe.lift();
      await expect.poll(scrolled).toBeGreaterThan(before);
      await expect(label).toHaveCount(0);
      await expect(menu).toHaveCount(0);
      // The list keeps scrolling after a swipe. Wait for it to stop before measuring rows.
      let last = -1;
      await expect
        .poll(
          async () => {
            const previous = last;
            last = await scrolled();
            return last === previous;
          },
          { intervals: [250] },
        )
        .toBe(true);
      await explorer.evaluate((element, top) => (element.scrollTop = top), before);

      const from = await middleOf(row);
      const still = await touchDown(page, from);
      await expect(menu).toBeVisible();
      await still.lift();
      await expect(menu).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);

      // Measure the destination before the menu hides the list from queries by role.
      const held = await scrolled();
      const into = await middleOf(explorerItem(page, "into"));
      const finger = await touchDown(page, from);
      await expect(menu).toBeVisible();
      // An ordinary swipe this far left would close the sidebar. A drag should leave it open.
      await finger.moveTo({ x: from.x - 70, y: into.y });
      await expect(menu).toHaveCount(0);
      await expect(label).toHaveText("dropped.md");
      await expect(explorer.locator(".nido-drop-target")).toBeVisible();
      expect(await scrolled()).toBe(held);
      await finger.lift();

      await expect(
        page.getByRole("dialog", {
          name: `Moved ${folder}/dropped.md to ${folder}/into/dropped.md`,
        }),
      ).toBeVisible();
      await expect(explorer).toBeVisible();
      expect(await readFile(nido.at(folder, "into/dropped.md"), "utf8")).toContain("# Dropped");
    } finally {
      await rm(nido.at(folder), { recursive: true, force: true });
    }
  },
);

test(
  "keeps the list in place when a touch drag closes the menu",
  layout,
  async ({ page, nido }) => {
    const folder = "touch-scroll-journey";
    await mkdir(nido.at(folder), { recursive: true });
    for (let index = 0; index < 60; index += 1) {
      await writeFile(nido.at(folder, `row-${String(index).padStart(2, "0")}.txt`), "");
    }
    const explorer = page.getByRole("navigation", { name: "Explorer" });
    const list = page.locator('nav[aria-label="Explorer"]');
    const scrolled = () => list.evaluate((element) => element.scrollTop);
    try {
      await page.goto(nido.nestPath);
      await openSidebar(page);
      await expandInExplorer(page, folder);
      await settled(page);
      // Scroll the focused folder just out of view. Its row needs to stay in the DOM so it can
      // regain focus when the menu closes.
      const opened = explorerItem(page, folder);
      await opened.focus();
      const top = (await explorer.boundingBox())!.y;
      const past = (await opened.boundingBox())!.y - top + 120;
      await list.evaluate((element, by) => (element.scrollTop += by), past);
      await expect(opened).toBeFocused();
      await settled(page);

      const held = await scrolled();
      const from = await middleOf(explorerItem(page, "row-10.txt"));
      const finger = await touchDown(page, from);
      await expect(page.getByRole("menu", { name: "Actions for row-10.txt" })).toBeVisible();
      await finger.moveTo({ x: from.x, y: from.y - 40 });
      await expect(page.locator("[data-drag-label]")).toHaveText("row-10.txt");
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(opened).toBeFocused();
      expect(await scrolled()).toBe(held);
      await finger.lift();
    } finally {
      await rm(nido.at(folder), { recursive: true, force: true });
    }
  },
);

/** Returns the center of the row in viewport coordinates. */
async function middleOf(row: Locator) {
  const box = (await row.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
