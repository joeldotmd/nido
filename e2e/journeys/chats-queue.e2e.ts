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
  await expect(waiting).toHaveText([/^reply\s*Waiting$/, /^steps\s*Waiting$/]);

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
