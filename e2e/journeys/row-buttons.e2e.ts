import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { endOf, openPage, saved } from "../support/page-typing.js";
import { expandInExplorer, hoverInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

test("a row's + makes a Page inside it at once, its hover offers the rest, and ⋯ opens the row's menu", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "row-buttons-journey";
  // A Page in folder form, named so no other journey's Page shares it.
  const seed = "row-buttons-seed";
  // The Pages list shows a Nido Page by its title, made from its name, and its buttons name it so.
  const title = "Row Buttons Seed";
  await mkdir(nido.at(folder, seed), { recursive: true });
  try {
    await writeFile(nido.at(folder, seed, "page.md"), "# Row seed\n");
    await page.goto(nido.nestPath);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Pages" })
      .click();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await pages.getByRole("button", { name: `${folder} contents`, exact: true }).click();
    const name = pages.getByRole("button", { name: title, exact: true });
    const more = pages.getByRole("button", { name: `More actions for ${title}`, exact: true });
    const plus = pages.getByRole("button", { name: `New page in ${title}`, exact: true });

    // The buttons show only while the pointer is over the row: until then, what holds them takes
    // no width.
    const buttons = more.locator("..");
    const width = async () => (await buttons.boundingBox())?.width ?? 0;
    await expect(name).toBeVisible();
    expect(await width()).toBe(0);
    await name.hover();
    await expect.poll(width).toBeGreaterThan(0);
    await expect(more).toBeVisible();
    await expect(plus).toBeVisible();

    // + is named by what its click makes. Resting on it opens what else it can make, and its
    // tooltip is gone by then. The tooltip shows only until the menu opens, too briefly to catch
    // on a busy machine: the unit test checks the one, then the other.
    await expect(plus).toHaveAccessibleName(`New page in ${title}`);
    await plus.hover();
    const menu = page.getByRole("menu", { name: `New page in ${title}` });
    await expect(menu.getByRole("group", { name: "Create" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "New page", exact: true })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    // Its click makes a Page inside the row at once, opens it, and shows it in the row.
    await plus.click();
    await expect(page).toHaveURL(/\/p\/untitled-/);
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["page.md", "untitled"]);
    await expect(pages.locator('[aria-current="page"]')).toHaveText("Untitled");

    // ⋯ opens the row's right-click menu.
    await name.hover();
    await more.click();
    const actions = page.getByRole("menu", { name: `Actions for ${title}` });
    await expect(actions.getByRole("menuitem").first()).toHaveText("Open in new tab");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("clicking + on a newly titled page creates a child in the renamed folder", async ({
  page,
  nido,
}) => {
  const folder = "row-buttons-title";
  const seed = "row-buttons-title-seed";
  const title = "Row Buttons Title Seed";
  await mkdir(nido.at(folder, seed), { recursive: true });
  try {
    await writeFile(nido.at(folder, seed, "page.md"), "# Title seed\n");
    await page.goto(nido.nestPath);
    await page
      .getByRole("tablist", { name: "Left panel views" })
      .getByRole("tab", { name: "Pages" })
      .click();
    const pages = page.getByRole("navigation", { name: "Pages" });
    await pages.getByRole("button", { name: `${folder} contents`, exact: true }).click();
    await pages.getByRole("button", { name: title, exact: true }).hover();
    await pages.getByRole("button", { name: `New page in ${title}`, exact: true }).click();
    await expect(page).toHaveURL(/\/p\/untitled-/);
    const field = page.getByRole("textbox", { name: "Title" });
    await expect(field).toBeFocused();
    await page.keyboard.type("Trip plan");

    // Clicking the "+" button saves the title on blur. Check that the child appears under
    // `trip-plan` even though the row still says “Untitled”.
    await pages.getByRole("button", { name: "Untitled", exact: true }).hover();
    await pages.getByRole("button", { name: "New page in Untitled", exact: true }).click();
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed))).sort())
      .toEqual(["page.md", "trip-plan"]);
    await expect
      .poll(async () => (await readdir(nido.at(folder, seed, "trip-plan"))).sort())
      .toEqual(["page.md", "untitled"]);
    await expect(page.getByText(/doesn.t exist/u)).toHaveCount(0);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("resting the pointer on a row's + while writing in a Page leaves the writing where it was", async ({
  page,
  nido,
}) => {
  const folder = "row-buttons-typing";
  try {
    const { file } = await openPage(page, nido, folder, "# Notes\n\nFirst line.\n");
    await endOf(page, "First line.");
    await page.keyboard.type(" Abc");

    // The pointer crosses the folder's row and rests on its +: the menu opens, focus stays put.
    await hoverInExplorer(page, folder);
    const plus = page
      .getByRole("navigation", { name: "Explorer" })
      .getByRole("button", { name: `New page in ${folder}`, exact: true });
    await plus.hover();
    const menu = page.getByRole("menu", { name: `New page in ${folder}` });
    await expect(menu).toBeVisible();
    expect(
      await page.evaluate(() => document.activeElement?.closest(".ProseMirror") !== null),
    ).toBe(true);

    // It leaves without a click: the menu closes, and the typing goes on in the Page. The pointer
    // moves as a person's does: while the menu is open, Playwright's hover would wait for the page
    // to take the pointer again.
    const line = await page
      .locator(".nido-page-content")
      .getByText("First line. Abc")
      .boundingBox();
    if (!line) throw new Error("The Page's line isn't on screen.");
    await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2, { steps: 10 });
    await expect(menu).toBeHidden();
    await page.keyboard.type("Xyz");
    await expect.poll(() => saved(page, file)).toContain("First line. AbcXyz\n");
  } finally {
    await rm(nido.at("inbox", folder), { recursive: true, force: true });
  }
});

test("a quick click on a row's + makes the Page, and no menu opens after it", async ({
  page,
  nido,
}) => {
  const folder = "row-buttons-quick";
  await mkdir(nido.at("inbox", folder), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, "inbox");
    await hoverInExplorer(page, folder);
    const plus = page
      .getByRole("navigation", { name: "Explorer" })
      .getByRole("button", { name: `New page in ${folder}`, exact: true });
    // The pointer arrives and clicks at once, well before the menu's delay.
    await plus.click();
    await expect(page).toHaveURL(/\/p\/untitled-/);
    // Longer than the menu's delay, with the pointer still on the +.
    await page.waitForTimeout(800);
    await expect(page.getByRole("menu", { name: `New page in ${folder}` })).toHaveCount(0);
  } finally {
    await rm(nido.at("inbox", folder), { recursive: true, force: true });
  }
});

test("after Enter on a row's +, resting the pointer on it opens the menu", async ({
  page,
  nido,
}) => {
  const folder = "row-buttons-enter";
  await mkdir(nido.at("inbox", folder), { recursive: true });
  try {
    await page.goto(nido.nestPath);
    await expandInExplorer(page, "inbox");
    const plus = page
      .getByRole("navigation", { name: "Explorer" })
      .getByRole("button", { name: `New page in ${folder}`, exact: true });
    // Enter on the "+", with the pointer elsewhere, makes the Page.
    await hoverInExplorer(page, folder);
    await plus.focus();
    await page.mouse.move(0, 0);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/p\/untitled-/);

    // The pointer then comes onto it and rests: the menu opens.
    await hoverInExplorer(page, folder);
    await plus.hover();
    await expect(page.getByRole("menu", { name: `New page in ${folder}` })).toBeVisible();
  } finally {
    await rm(nido.at("inbox", folder), { recursive: true, force: true });
  }
});
