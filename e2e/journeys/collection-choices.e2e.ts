import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { expect, test } from "../support/fixtures.js";

test("selects, creates, recolors, renames and deletes a choice in a Collection table", async ({
  page,
  nido,
}) => {
  // Its own folder: the worker's Home is shared with the other journeys.
  const folder = "collection-choices-journey";
  const pageOf = (...path: string[]) => nido.at(folder, ...path, "page.md");
  await mkdir(nido.at(folder, "passport"), { recursive: true });
  try {
    await writeFile(
      pageOf(),
      [
        "---",
        "title: Choices",
        "nido:",
        "  schema: nido.page.v1",
        "  id: 01900000-0000-7000-8000-0000000c0001",
        "  collection:",
        "    fields:",
        "      Area:",
        "        type: single-choice",
        "        choices:",
        "          - { name: Home, color: orange }",
        "          - { name: Admin, color: purple }",
        "    views:",
        "      - { name: All, layout: table, show: [Area] }",
        "---",
        "",
      ].join("\n"),
    );
    await writeFile(pageOf("passport"), "---\ntitle: Passport\nArea: Admin\n---\n");
    await page.goto(`${nido.nestPath}/open?path=${folder}`);
    const cell = (value: string) => page.getByRole("button", { name: `Area: ${value}` });
    const field = page.getByRole("combobox", { name: "Find or create a choice for Area" });

    await cell("Admin").click();
    await expect(field).toBeFocused();
    await page.getByRole("option", { name: "Home" }).click();
    await expect.poll(() => readFile(pageOf("passport"), "utf8")).toContain("Area: Home");

    await cell("Home").click();
    await expect(field).toBeFocused();
    await page.keyboard.type("Garden");
    await page.keyboard.press("Enter");
    await expect(cell("Garden")).toBeFocused();
    await expect.poll(() => readFile(pageOf("passport"), "utf8")).toContain("Area: Garden");
    await expect.poll(() => readFile(pageOf(), "utf8")).toContain("name: Garden");

    await cell("Garden").click();
    await page.getByRole("option", { name: "Garden" }).hover();
    await page.getByRole("button", { name: "Change Garden" }).click();
    const menu = page.getByRole("dialog", { name: "Garden" });
    await menu.getByRole("button", { name: "Green" }).click();
    await expect(menu.getByRole("button", { name: "Green" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const saved = await readFile(pageOf(), "utf8");
    expect(saved).toMatch(/Garden[^-]*green/u);
    expect(saved).toMatch(/Home[^-]*orange/u);

    const name = menu.getByRole("textbox", { name: "Choice name" });
    await name.fill("Yard");
    await name.press("Enter");
    await expect(page.getByRole("option", { name: "Yard" })).toBeVisible();
    await expect(field).toBeFocused();
    expect(await readFile(pageOf("passport"), "utf8")).toContain("Area: Yard");
    expect(await readFile(pageOf(), "utf8")).toMatch(/Yard[^-]*green/u);

    await page.getByRole("option", { name: "Yard" }).hover();
    await page.getByRole("button", { name: "Change Yard" }).click();
    await page
      .getByRole("dialog", { name: "Yard", exact: true })
      .getByRole("button", { name: "Delete choice" })
      .click();
    const question = page.getByRole("dialog", { name: "Delete choice" });
    await expect(question).toContainText("This will remove “Yard” from 1 page in “Choices”.");
    await question.getByRole("button", { name: "Delete" }).click();
    await expect(cell("Empty")).toBeVisible();
    expect(await readFile(pageOf("passport"), "utf8")).not.toContain("Yard");
    expect(await readFile(pageOf(), "utf8")).not.toContain("Yard");
  } finally {
    await rm(nido.at(folder), { recursive: true, force: true });
  }
});
