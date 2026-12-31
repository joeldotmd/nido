import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chatsTest as test, expect } from "../support/fixtures.js";
import { startChat } from "../support/chats.js";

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
  const missing = join(folder, "fake-agent-start-failure");
  await mkdir(folder, { recursive: true });
  await writeFile(missing, "not-installed");
  await page.goto(nido.nestPath);
  await startChat(page, folder, "Ping");
  const reason = page.getByText("fake isn't installed.", {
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

for (const { cause, reason } of [
  { cause: "wrong-path", reason: "Fake agent failed to start." },
  { cause: "sign-in", reason: "Sign-in required. You must sign in to Fake agent to continue." },
  { cause: "quit", reason: "Fake agent quit during startup." },
]) {
  test(`Retry gets a reply after the agent fails to start (${cause}) and Chats restarts`, async ({
    page,
    nido,
  }) => {
    const folder = nido.at("resources", `failed-start-${cause}`);
    const failure = join(folder, "fake-agent-start-failure");
    await mkdir(folder, { recursive: true });
    await writeFile(failure, cause);
    await page.goto(nido.nestPath);
    await startChat(page, folder, "Ping");
    const line = page.getByText(reason, { exact: true });
    const retry = page.getByRole("button", { name: "Retry" });
    await expect(line).toHaveCount(1);
    await expect(retry).toBeVisible();

    await nido.restartChats();
    await rm(failure);
    await retry.click();
    const answered = async () => {
      await expect(page.getByText("pong", { exact: true })).toBeVisible();
      await expect(line).toHaveCount(1);
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole("paragraph").filter({ hasText: /^Ping$/ })).toHaveCount(1);
    };
    await answered();
    await page.reload();
    await answered();
  });
}
