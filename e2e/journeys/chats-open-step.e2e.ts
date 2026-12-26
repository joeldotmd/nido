import { chatsTest as test, expect, layout } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test(
  "opens a step's request and response: under its row, or in a sheet on a phone",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openSidebar(page);
    await page
      .getByRole("tablist", { name: "Contexts" })
      .getByRole("tab", { name: "Chats" })
      .click();
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await page.getByRole("button", { name: /^(Choose folder|Folder: )/ }).click();
    await page.getByRole("menuitem", { name: "Choose folder…" }).click();
    const dialog = page.getByRole("dialog", { name: "Choose folder" });
    await dialog.getByRole("textbox", { name: "Path" }).fill(nido.at("resources"));
    await dialog.getByRole("button", { name: "Choose" }).click();
    await expect(dialog).toBeHidden();

    // The fake agent reads a file and runs the tests; the command's output comes as its terminal.
    const box = page.getByRole("textbox", { name: "Message Fake agent" });
    await box.fill("steps");
    await box.press("Enter");
    const run = page.getByRole("button", { name: /^Ran ?bun test/ });
    await expect(run).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop" })).toBeHidden();

    const phone = (page.viewportSize()?.width ?? 1280) < 640;
    await run.click();
    if (phone) {
      // A sheet on the step, with Request and Response; Back lists the reply's steps.
      const sheet = page.getByRole("dialog");
      await expect(sheet.getByText("Command")).toBeVisible();
      await expect(sheet.getByText("Run the tests")).toBeVisible();
      await expect(sheet.getByText(/1 pass\s+0 fail/)).toBeVisible();
      await sheet.getByRole("button", { name: "Back" }).click();
      await expect(sheet.getByText("Summary")).toBeVisible();
      await sheet.getByRole("button", { name: /^Read ?answer\.ts/ }).click();
      await expect(sheet.getByText("File path")).toBeVisible();
      await sheet.getByRole("button", { name: "Close" }).click();
      await expect(sheet).toBeHidden();
      return;
    }
    // Desktop: a block under the row, the command and its output as a terminal shows them.
    await expect(run).toHaveAttribute("aria-expanded", "true");
    const block = page.getByRole("region", { name: "Ran bun test" });
    await expect(block).toContainText("$ bun test");
    await expect(block).toContainText(/1 pass\s+0 fail/);
    await page.getByRole("button", { name: /^Read ?answer\.ts/ }).click();
    const read = page.getByRole("region", { name: "Read answer.ts" });
    await expect(read.getByText("File path")).toBeVisible();
    await expect(read.getByText("export const answer = 41;")).toBeVisible();
    await run.click();
    await expect(block).toBeHidden();
    await expect(read).toBeVisible();
  },
);
