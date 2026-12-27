import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

test("makes a Project from the Projects list, in the folder picked", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "new-project-journey";
  const name = "new-project-journey-kitchen";
  // The Projects list shows its title: the name typed.
  const title = name;
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Projects" })
      .click();
    await page.getByRole("button", { name: "New project" }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });

    // Escape makes nothing.
    await dialog.getByRole("textbox", { name: "Name" }).fill("unused");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(await readdir(nido.at(folder))).toEqual([]);

    await page.getByRole("button", { name: "New project" }).click();
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("combobox", { name: "Template" }).click();
    await page.getByRole("option", { name: "Software" }).click();
    await dialog.getByRole("button", { name: "Choose folder" }).click();
    await dialog
      .getByRole("list", { name: "Location" })
      .getByRole("button", { name: folder, exact: true })
      .click();
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toHaveCount(0);

    // It is made there as a Project, opens, and is listed.
    await expect(page).toHaveURL(new RegExp(name));
    expect(await readFile(nido.at(folder, name, "page.md"), "utf8")).toMatch(/role: project/);
    await expect(
      page
        .getByRole("navigation", { name: "Projects" })
        .getByRole("button", { name: title, exact: true }),
    ).toBeVisible();

    // The search narrows the list to it. Rows' own buttons, + and ⋯, have no text.
    await page.getByRole("textbox", { name: "Search projects" }).fill("journey-kitchen");
    await expect(
      page
        .getByRole("navigation", { name: "Projects" })
        .getByRole("button")
        .filter({ hasText: /\S/ }),
    ).toHaveText([title]);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("makes a Project inside the folder shown, from Contents' +", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "new-project-from-add";
  const name = "garden";
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await openInExplorer(page, folder);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "New project" }).click();
    const dialog = page.getByRole("dialog", { name: "New project" });

    // Location starts at the folder shown.
    await expect(dialog.getByRole("button", { name: "Choose folder" })).toHaveAccessibleDescription(
      `Location ${folder}`,
    );
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page).toHaveURL(new RegExp(name));
    const saved = await readFile(nido.at(folder, name, "page.md"), "utf8");
    expect(saved).toMatch(/role: project/);
    // Its title is the name typed, and its text starts without the template's heading.
    expect(saved).toMatch(/^title: garden$/mu);
    await expect(page.getByRole("heading", { name, exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Project Name" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
