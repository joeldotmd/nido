import { readFile, writeFile } from "node:fs/promises";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

test("renames a Page from its menu, and a link to it still opens it", async ({ page, nido }) => {
  await writeFile(nido.at("resources/rename-target.md"), "# Rename target\n");
  await writeFile(
    nido.at("resources/rename-linker.md"),
    "# Rename linker\n\nSee [the target](rename-target.md).\n",
  );
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "rename-target.md");
  await expect(page.getByRole("heading", { name: "Rename target", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  // The name in the breadcrumb turns into a field.
  const field = page.getByRole("textbox", { name: "Name" });
  await field.fill("rename-linker.md");
  await field.press("Enter");
  await expect(field).toHaveAccessibleDescription(
    "A file or folder named rename-linker.md already exists at this location. Choose a different name.",
  );
  await field.fill("renamed-target.md");
  await field.press("Enter");

  // The toast, which is a dialog of its own.
  await expect(
    page.getByRole("dialog", { name: "Renamed rename-target.md to renamed-target.md" }),
  ).toBeVisible();
  await expect(field).toHaveCount(0);
  await expect(page).toHaveURL(/\/p\/renamed-target-md-[0-9a-f]{32}/);
  expect(await readFile(nido.at("resources/rename-linker.md"), "utf8")).toContain(
    "[the target](renamed-target.md)",
  );

  await openInExplorer(page, "resources", "rename-linker.md");
  await page.getByRole("link", { name: "the target" }).click();
  await expect(page).toHaveURL(/\/p\/renamed-target-md-[0-9a-f]{32}/);
  await expect(page.getByRole("heading", { name: "Rename target", exact: true })).toBeVisible();
});
