import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import type { Locator } from "@playwright/test";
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
      page.getByRole("combobox", { name: "Find or create a choice for Place" }),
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

test("opens page search and saves the edited property value", async ({ page, nido }) => {
  const folder = "page-properties-search";
  const file = nido.at(folder, "page.md");
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(
      file,
      `---
title: Trip
Budget: 1200
nido:
  schema: nido.page.v1
  id: 01900000-0000-7000-8000-0000000a0006
  fields:
    Budget: { type: number }
---

Pack the lantern.
`,
    );
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    // Properties can show just before the page text. Search opens only once the text shows.
    await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
    await page.getByRole("button", { name: "Budget: 1200" }).click();
    await page.keyboard.type("5");
    await page.keyboard.press("ControlOrMeta+KeyF");
    const search = page.getByRole("search");
    const field = search.getByRole("textbox", { name: "Search text" });
    await expect(field).toBeFocused();
    await field.fill("lantern");
    await expect(search).toContainText("1/1");
    await expect.poll(() => readFile(file, "utf8")).toContain("Budget: 12005");
    await field.press("Escape");
    await expect(search).toHaveCount(0);

    // Opening search removes the field, so Escape should focus its replacement.
    const properties = page.getByRole("group", { name: "Properties" });
    const closesOn = async (button: Locator, words?: string) => {
      await page.keyboard.press("ControlOrMeta+KeyF");
      await expect(field).toBeFocused();
      if (words !== undefined) {
        await field.fill(words);
        await expect(search).toContainText("0/0");
      }
      // The replacement button may appear after search opens.
      await expect(button).toBeVisible();
      await field.press("Escape");
      await expect(button).toBeFocused();
    };
    await properties.getByRole("button", { name: "Budget: 12005" }).click();
    await page.keyboard.type("7");
    await closesOn(properties.getByRole("button", { name: "Budget: 120057" }));
    await page.keyboard.press("Enter");
    await page.keyboard.type("9");
    await closesOn(properties.getByRole("button", { name: "Budget: 1200579" }), "zebra");

    const name = properties.getByRole("textbox", { name: "Property name" });
    await properties.getByRole("button", { name: "Budget", exact: true }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await expect(name).toBeFocused();
    await name.fill("Cost");
    await closesOn(properties.getByRole("button", { name: "Cost", exact: true }));

    await properties.getByRole("button", { name: "Add property" }).click();
    await page.getByRole("menuitem", { name: "Number" }).click();
    await expect(name).toBeFocused();
    await name.fill("Days");
    await closesOn(properties.getByRole("button", { name: "Days", exact: true }));

    // Leaving the name blank creates no row, so focus returns to Add property.
    await properties.getByRole("button", { name: "Add property" }).click();
    await page.getByRole("menuitem", { name: "Number" }).click();
    await expect(name).toBeFocused();
    await closesOn(properties.getByRole("button", { name: "Add property" }));
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});

test("keeps the start field and Save button in view when editing a timed range in a short window", async ({
  page,
  nido,
}) => {
  const folder = "page-properties-low-window";
  await page.setViewportSize({ width: 1280, height: 650 });
  await mkdir(nido.at(folder), { recursive: true });
  try {
    await writeFile(
      nido.at(folder, "page.md"),
      `---
title: Trip
Budget: 1200
Place: Lisbon
Stay: 2027-01-15T14:30/2027-01-20T11:00
nido:
  schema: nido.page.v1
  id: 01900000-0000-7000-8000-0000000a0007
  fields:
    Budget: { type: number }
    Place: { type: text }
    Stay: { type: date-range }
---

Pack the lantern.
`,
    );
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    await page.getByRole("button", { name: /^Stay: / }).click();
    const panel = page.getByRole("dialog", { name: "Stay" });
    await expect(panel.getByRole("textbox", { name: "Start" })).toBeInViewport({ ratio: 1 });
    await expect(panel.getByRole("button", { name: "Save" })).toBeInViewport({ ratio: 1 });
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
