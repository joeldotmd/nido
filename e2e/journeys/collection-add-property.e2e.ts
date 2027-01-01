import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";

test("adds a property from a table's header, in that view only", async ({ page, nido }) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "collection-add-property-journey";
  const pageOf = (...path: string[]) => nido.at(folder, ...path, "page.md");
  await mkdir(nido.at(folder, "passport"), { recursive: true });
  try {
    await writeFile(
      pageOf(),
      [
        "---",
        "title: Errands",
        "nido:",
        "  schema: nido.page.v1",
        "  id: 01900000-0000-7000-8000-0000000c0002",
        "  collection:",
        "    fields:",
        "      Due: { type: date }",
        "      Notes: { type: text }",
        "    views:",
        "      - { name: All, layout: table, show: [Due] }",
        "      - { name: Short, layout: table, show: [Due] }",
        "---",
        "",
      ].join("\n"),
    );
    await writeFile(pageOf("passport"), "---\ntitle: Passport\nNotes: Photo first\n---\n");
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    const table = page.getByRole("tabpanel", { name: "All" });
    const add = table.getByRole("button", { name: "Add property" });

    await add.click();
    await page.getByRole("menuitem", { name: "Notes" }).click();
    await expect(table.getByRole("button", { name: "Notes: Photo first" })).toBeVisible();

    await add.click();
    await page.getByRole("menuitem", { name: "Number" }).click();
    await expect(table.getByRole("textbox", { name: "Property name" })).toBeFocused();
    await page.keyboard.type("Due");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toHaveText(
      "A property named “Due” already exists in “Errands”.",
    );
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Fee");
    await page.keyboard.press("Enter");
    await expect(table.getByRole("columnheader", { name: "Fee" })).toBeVisible();
    await expect(add).toBeFocused();

    await table.getByRole("button", { name: "Fee: Empty" }).click();
    await page.keyboard.type("120");
    await page.keyboard.press("Enter");
    await expect.poll(() => readFile(pageOf("passport"), "utf8")).toContain("Fee: 120");
    const saved = await readFile(pageOf(), "utf8");
    expect(saved).toMatch(/name: All,[^\n]*show: \[\s*Due, Notes, Fee\s*\]/u);
    expect(saved).toMatch(/name: Short,[^\n]*show: \[\s*Due\s*\]/u);
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
