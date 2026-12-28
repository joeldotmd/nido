import { expect, type Page } from "@playwright/test";
import { openSidebar } from "./workspace.js";

/** Starts a chat in `folder` and waits for the chat URL. The reply may still be running. */
export async function startChat(page: Page, folder: string, message: string) {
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
