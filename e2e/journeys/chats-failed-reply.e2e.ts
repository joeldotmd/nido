import type { Page } from "@playwright/test";
import { chatsTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

/** Starts a chat in the Nest's resources folder with `message`, and waits for its reply to end. */
async function startChat(page: Page, folder: string, message: string) {
  await openSidebar(page);
  await page
    .getByRole("tablist", { name: "Left panel views" })
    .getByRole("tab", { name: "Chats" })
    .click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await page.getByRole("button", { name: /^(Choose folder|Folder: )/ }).click();
  await page.getByRole("menuitem", { name: "Choose folder…" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose folder" });
  await dialog.getByRole("textbox", { name: "Path" }).fill(folder);
  await dialog.getByRole("button", { name: "Choose" }).click();
  await expect(dialog).toBeHidden();
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  await box.fill(message);
  await box.press("Enter");
  await expect(page).toHaveURL(/\/chats\/CONV-[0-9a-f]{24}$/);
}

/** The row under a failed reply that gives the agent's reason. */
const reasonRow = (page: Page) =>
  page.getByText(/Unable to finish this reply with/).locator("xpath=ancestor::p[1]");

test("a reply that fails before any text says why, and still does after a reload", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "sign-in-error");
  await expect(reasonRow(page)).toHaveText(
    "Unable to finish this reply with Fake agent: Sign in to continue, then send your message again.",
  );
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await page.reload();
  await expect(reasonRow(page)).toBeVisible();
});

test("a reply that fails after some text keeps the text, and says why after it", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "error");
  await expect(page.getByText("Let me check", { exact: true })).toBeVisible();
  await expect(reasonRow(page)).toHaveText(
    "Unable to finish this reply with Fake agent: The agent is busy. Try again later.",
  );
});
