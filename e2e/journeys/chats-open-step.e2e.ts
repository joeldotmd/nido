import { chatsTest as test, expect, layout } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test(
  "opens step details from a finished reply’s summary inline on desktop and in a sheet on a phone",
  layout,
  async ({ page, nido }) => {
    await page.goto(nido.nestPath);
    await openSidebar(page);
    await page
      .getByRole("tablist", { name: "Left panel views" })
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
    // Once the reply ends, its steps fold to one row above its answer.
    const summary = page.getByRole("button", { name: /^Worked for .+, 2 steps$/ });
    await expect(summary).toBeVisible();
    await expect(page.getByText("The tests pass.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop" })).toBeHidden();

    const phone = (page.viewportSize()?.width ?? 1280) < 640;
    await summary.click();
    if (phone) {
      // Select a step to see its request and response in the same sheet.
      const sheet = page.getByRole("dialog");
      await expect(sheet.getByText("Summary")).toBeVisible();
      await sheet.getByRole("button", { name: /^Ran ?bun test/ }).click();
      await expect(sheet.getByText("Command")).toBeVisible();
      await expect(sheet.getByText("Run the tests")).toBeVisible();
      await expect(sheet.getByText(/1 pass\s+0 fail/)).toBeVisible();
      await sheet.getByRole("button", { name: "Back" }).click();
      await expect(sheet.getByText("Summary")).toBeVisible();
      await sheet.getByRole("button", { name: /^Read ?answer\.ts/ }).click();
      await expect(sheet.getByText("File path")).toBeVisible();
      await sheet.getByRole("button", { name: "Close" }).click();
      await expect(sheet).toBeHidden();
      await expect(summary).toBeFocused();
      return;
    }
    // On desktop, the command and its output appear below the step.
    await expect(summary).toHaveAttribute("aria-expanded", "true");
    const run = page.getByRole("button", { name: /^Ran ?bun test/ });
    await run.click();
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
    // Folding the reply again hides its steps.
    await summary.click();
    await expect(read).toBeHidden();
  },
);
