import type { Page } from "@playwright/test";
import { chatsTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

/** Starts a chat in the chosen folder and sends the first message. */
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

test("a reply completed while updates are blocked appears once after reconnection", async ({
  page,
  nido,
}) => {
  // Allow extra time for the API to restart.
  test.slow();
  const notice = page.getByRole("status").filter({ hasText: "Unable to connect to the server." });
  const status = (words: string) => page.getByRole("status").filter({ hasText: words });
  const card = page.getByRole("region", { name: "Permission request" });
  const timer = page.locator("p[data-indicator] > span.tabular-nums");
  const chatEvents = /\/chats\/events\?/;

  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "permission");
  await expect(card).toBeVisible();
  await expect(timer).toBeVisible();

  // Block chat events across the restart so the API can recover before live updates resume.
  await page.route(chatEvents, (route) => route.abort());
  await nido.stopApi();
  await expect(notice).toBeVisible();
  await expect(status("Waiting for permission")).toHaveCount(1);
  const held = await timer.textContent();
  await page.waitForTimeout(2_500);
  expect(await timer.textContent()).toBe(held);
  await expect(status("Reconnecting…")).toHaveCount(0);

  // With only chat events blocked, Reconnecting… replaces the status and timer.
  await nido.startApi();
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expect(status("Reconnecting…")).toHaveCount(1);
  await expect(timer).toHaveCount(0);

  // Deny the request while updates are blocked so the chat has to catch up afterward.
  await card.getByRole("button", { name: "Deny" }).click();
  await page.unroute(chatEvents);
  const reply = page.getByText(/The edit was refused, so \.env is unchanged\./);
  await expect(reply).toHaveCount(1, { timeout: 15_000 });
  await expect(status("Reconnecting…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
});
