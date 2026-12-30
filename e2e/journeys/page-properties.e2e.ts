import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";

test("changes a page's properties, also while its text is being saved", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "page-properties-journey";
  const file = nido.at(folder, "page.md");
  const saved = () => readFile(file, "utf8");
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(
      file,
      [
        "---",
        "title: Trip",
        "Budget: 1200",
        "nido:",
        "  schema: nido.page.v1",
        "  id: 01900000-0000-7000-8000-0000000a0005",
        "  fields:",
        "    Budget: { type: number }",
        "---",
        "",
        "Four days.",
        "",
      ].join("\n"),
    );
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    const properties = page.getByRole("group", { name: "Properties" });

    // The text's save waits at the server while the property is changed.
    let letGo = () => {};
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    let holding = false;
    await page.route("**/items/document/edits", async (route) => {
      holding = true;
      await held;
      await route.continue();
    });
    await page.getByText("Four days.").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" The last one is free.");
    await expect.poll(() => holding).toBe(true);
    await properties.getByRole("button", { name: "Budget: 1200" }).click();
    const budget = properties.getByRole("textbox", { name: "Budget" });
    await budget.fill("1500");
    await budget.press("Enter");
    letGo();
    await expect.poll(saved).toContain("Budget: 1500");
    await expect.poll(saved).toContain("Four days. The last one is free.");
    await expect(page.getByText("Four days. The last one is free.")).toBeVisible();

    // A new property, from its type to its value.
    await properties.getByRole("button", { name: "Add property" }).click();
    await page.getByRole("menuitem", { name: "One choice" }).click();
    const name = properties.getByRole("textbox", { name: "Property name" });
    await expect(name).toBeFocused();
    await page.keyboard.type("Place");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("combobox", { name: "Find or add a choice for Place" }),
    ).toBeFocused();
    await page.keyboard.type("Lisbon");
    await page.keyboard.press("Enter");
    await expect(properties.getByRole("button", { name: "Place: Lisbon" })).toBeVisible();
    await expect.poll(saved).toContain("Place: Lisbon");

    // Its menu renames it, and the value goes along.
    // Its open menu hides the page around it from screen readers.
    const label = page
      .getByRole("group", { name: "Properties", includeHidden: true })
      .getByRole("button", { name: "Budget", exact: true, includeHidden: true });
    const rename = page.getByRole("menuitem", { name: "Rename" });
    await label.click();
    await expect(page.getByRole("menuitem", { name: "Type Number" })).toBeVisible();
    // A second click closes it.
    await label.click();
    await expect(rename).toBeHidden();
    await label.click();
    await rename.click();
    await expect(name).toBeFocused();
    await name.fill("Cost");
    await name.press("Enter");
    await expect(properties.getByRole("button", { name: "Cost: 1500" })).toBeVisible();
    await expect.poll(saved).toContain("Cost: 1500");
    expect(await saved()).toContain("Four days. The last one is free.");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
