import { expandInExplorer, explorerItem } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

test("copies a file's path and its full path from its right-click menu in the Explorer", async ({
  page,
  context,
  nido,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.goto(nido.nestPath);
  await expandInExplorer(page, "inbox");

  const note = explorerItem(page, "quick-note.md");
  await note.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy path", exact: true }).click();
  await expect.poll(clipboard).toBe("inbox/quick-note.md");

  await note.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy full path", exact: true }).click();
  await expect.poll(clipboard).toBe(nido.at("inbox", "quick-note.md"));
});
