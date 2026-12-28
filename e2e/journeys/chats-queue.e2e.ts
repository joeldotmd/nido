import { chatsTest as test, expect } from "../support/fixtures.js";
import { startChat } from "../support/chats.js";

test("waiting messages survive a reload and Undo send removes only the chosen message", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "slow");
  await expect(page.getByText("Working on it", { exact: true })).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  for (const message of ["reply", "steps"]) {
    await box.fill(message);
    await box.press("Enter");
    await expect(box).toHaveValue("");
  }
  const waiting = page.getByRole("group", { name: /^Waiting message, / });
  await expect(waiting).toHaveCount(2);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(waiting).toHaveText([/^reply\s*Waiting·Send now$/, /^steps\s*Waiting·Send now$/]);

  await waiting.nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Undo send" }).click();
  await expect(box).toHaveValue("steps");
  await expect(waiting).toHaveCount(1);

  // Stopping the current reply lets the agent answer the remaining message.
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);
  await expect(page.getByRole("paragraph").filter({ hasText: /^reply$/ })).toHaveCount(1);
  await expect(page.getByRole("paragraph").filter({ hasText: /^steps$/ })).toHaveCount(0);
});

test("Send now stops the reply and sends the second waiting message first", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "slow");
  await expect(page.getByText("Working on it", { exact: true })).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  // The second "slow" reply gives us time to check that "reply" is still waiting.
  for (const message of ["reply", "slow"]) {
    await box.fill(message);
    await box.press("Enter");
    await expect(box).toHaveValue("");
  }
  const waiting = page.getByRole("group", { name: /^Waiting message, / });
  await expect(waiting).toHaveCount(2);

  await waiting.nth(1).getByRole("button", { name: "Send now" }).click();
  await expect(page.getByText("Working on it", { exact: true })).toHaveCount(2);
  await expect(waiting).toHaveText([/^reply/]);
  await expect(page.getByText("Stopped", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);

  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await expect(waiting).toHaveCount(0);
});
