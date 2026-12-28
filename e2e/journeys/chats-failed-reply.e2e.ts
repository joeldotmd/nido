import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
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

test("a reply that fails before any text says why, and still does after a reload", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "sign-in-error");
  const reason = page.getByText("Sign-in required. You must sign in to Fake agent to continue.", {
    exact: true,
  });
  await expect(reason).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await page.reload();
  await expect(reason).toBeVisible();
});

test("a reply that fails after some text keeps the text, and says why after it", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "error");
  await expect(page.getByText("Let me check", { exact: true })).toBeVisible();
  await expect(
    page.getByText("The agent is busy. Try again later.", { exact: true }),
  ).toBeVisible();
});

test("a reply whose agent dies keeps its text, and says why, and Retry answers the message", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "crash");
  const line = page.getByText("Connection interrupted. Check your connection and try again.", {
    exact: true,
  });
  await expect(page.getByText("Starting", { exact: true })).toBeVisible();
  // The visible line comes before the screen reader announcement.
  await expect(line.first()).toBeVisible();

  // Both attempts share one message. Once the second reply finishes, neither offers Retry.
  const retry = page.getByRole("button", { name: "Retry" });
  await retry.press("Enter");
  const twoAttempts = async () => {
    await expect(page.getByText("pong", { exact: true })).toBeVisible();
    await expect(page.getByText("Starting", { exact: true })).toBeVisible();
    await expect(line).toHaveCount(1);
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("paragraph").filter({ hasText: /^crash$/ })).toHaveCount(1);
  };
  await twoAttempts();
  // When Retry disappears, focus stays with the first attempt, on its Copy button.
  await expect(page.getByRole("button", { name: "Copy", exact: true }).first()).toBeFocused();
  await page.reload();
  await twoAttempts();
});

test("after a failed start and a reload, Retry gets a reply without duplicating the message", async ({
  page,
  nido,
}) => {
  const folder = nido.at("resources", "failed-start");
  const missing = join(folder, "fake-agent-missing");
  await mkdir(folder, { recursive: true });
  await writeFile(missing, "");
  await page.goto(nido.nestPath);
  await startChat(page, folder, "Ping");
  const reason = page.getByText("Unable to start Fake agent: fake isn't installed", {
    exact: true,
  });
  const retry = page.getByRole("button", { name: "Retry" });
  await expect(reason).toHaveCount(1);
  // Both failures stay visible, but only the latest one offers Retry.
  await retry.click();
  await expect(reason).toHaveCount(2);
  await expect(retry).toHaveCount(1);

  await rm(missing);
  await page.reload();
  await retry.click();
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole("paragraph").filter({ hasText: /^Ping$/ })).toHaveCount(1);
});
