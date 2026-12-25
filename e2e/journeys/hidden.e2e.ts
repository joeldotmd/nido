import { expect, test } from "../support/fixtures.js";
import { expandInExplorer, explorerItem, explorerRow, openSidebar } from "../support/workspace.js";

// The last is an Office lock file in `resources`.
const HIDDEN = [".nido", ".archive", ".stfolder", ".DS_Store", "Thumbs.db", "~$draft.docx"];

test("hides dotfiles and system files until peeked, from the empty space's menu or by shortcut", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await expandInExplorer(page, "resources");
  await expect(explorerItem(page, "samples")).toBeVisible();
  for (const name of HIDDEN) await expect(explorerItem(page, name)).toHaveCount(0);

  // View hidden files is in the right-click menu of the Explorer's empty space, below its tree.
  const explorer = page.getByRole("navigation", { name: "Explorer" });
  const box = await explorer.boundingBox();
  if (!box) throw new Error("No Explorer");
  await explorer.click({ button: "right", position: { x: 24, y: box.height - 24 } });
  const peek = page.getByRole("menuitemcheckbox", { name: /View hidden files/ });
  await expect(peek).toHaveAttribute("aria-checked", "false");
  // The shortcut the app shows for this browser: ⌘⇧. on a Mac, Ctrl+H elsewhere.
  const hint = await peek.locator("[data-slot=context-menu-shortcut]").textContent();
  const shortcut = hint === "⌘⇧." ? "Meta+Shift+Period" : "Control+H";
  await peek.click();
  await page.keyboard.press("Escape");
  // On a narrow screen, Escape closes the sidebar's overlay once the menu has closed.
  await openSidebar(page);
  await expect(explorerItem(page, ".nido")).toBeVisible();
  // Every revealed item looks the same: hidden folders are dimmed like hidden files.
  await expect(explorerRow(page, ".nido")).toHaveAttribute("data-hidden", "");
  await expect(explorerRow(page, ".archive")).toHaveAttribute("data-hidden", "");
  await expect(explorerItem(page, "~$draft.docx")).toBeVisible();
  await expandInExplorer(page, ".archive");
  await expect(explorerItem(page, "old-project")).toBeVisible();

  await page.keyboard.press(shortcut);
  await expect(explorerItem(page, ".nido")).toHaveCount(0);
  await page.keyboard.press(shortcut);
  await expect(explorerItem(page, ".nido")).toBeVisible();
});

test("dims Git-ignored items in a repository", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await expandInExplorer(page, "code", "app");
  await expect(explorerRow(page, "node_modules")).toHaveAttribute("data-hidden", "");
  await expect(explorerRow(page, "debug.log")).toHaveAttribute("data-hidden", "");
  await expect(explorerRow(page, "src")).not.toHaveAttribute("data-hidden");
});

test("finds a nested file by name, with its location", async ({ page, nido }) => {
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("textbox", { name: "Find by name" }).fill("script.ts");
  const result = page
    .getByRole("list", { name: "Search results" })
    .getByRole("button", { name: /^script\.ts/ });
  await expect(result.getByText("resources/samples")).toHaveClass(/nido-inline-code/);
  await result.click();
  await expect(page.getByRole("heading", { level: 1, name: "script.ts" })).toBeAttached();
});
