import { chatsTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test("starts a chat in a chosen folder, gets the agent's reply, and stops a slow one", async ({
  page,
  context,
  nido,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await page
    .getByRole("tablist", { name: "Left panel views" })
    .getByRole("tab", { name: "Chats" })
    .click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "What are we working on?" }),
  ).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "Open tabs" }).getByRole("tab");
  await expect(tabs.last()).toHaveText("New chat");

  // A folder typed on the computer, checked by the server before it's taken.
  await page.getByRole("button", { name: /^(Choose folder|Folder: )/ }).click();
  await page.getByRole("menuitem", { name: "Choose folder…" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose folder" });
  const path = dialog.getByRole("textbox", { name: "Path" });
  await path.fill(nido.at("no-such-folder"));
  await dialog.getByRole("button", { name: "Choose" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("There's no folder at that path.");
  await path.fill(nido.at("resources"));
  await dialog.getByRole("button", { name: "Choose" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Folder: / })).toHaveText("resources");
  await expect(page.getByRole("button", { name: "Agent and model" })).toHaveText("Fake agent");

  // The first message makes the chat, titled by its first line, and the tab becomes the chat's.
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  await box.fill("Say pong, please");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/chats\/CONV-[0-9a-f]{24}$/);
  await expect(tabs.last()).toHaveText("Say pong, please");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();

  // The thought starts collapsed.
  const thought = page.getByRole("button", { name: /^Thought/ });
  await expect(thought).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("The user wants one word back.")).toHaveCount(0);
  await thought.click();
  await expect(page.getByRole("region", { name: "Thought" })).toHaveText(
    "The user wants one word back.",
  );

  // Open the summary to check that both the file read and the test run succeeded.
  await box.fill("steps");
  await box.press("Enter");
  await expect(page.getByText("The tests pass.", { exact: true })).toBeVisible();
  const summary = page.getByRole("button", { name: /^Worked for .+, 2 steps$/ });
  await summary.click();
  const doneSteps = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("img", { name: "Done" }) });
  await expect(doneSteps).toHaveText([/^Read\s*answer\.ts/, /^Ran\s*bun test/]);
  // The visible status ends and the live region announces the reply.
  const statusRegion = (words: RegExp) => page.getByRole("status").filter({ hasText: words });
  await expect(statusRegion(/^Fake agent replied$/)).toHaveCount(1);

  // Copy the reply's text without its steps.
  await page.getByRole("button", { name: "Copy" }).last().click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/The tests pass\.$/);
  expect(copied).not.toContain("answer.ts");

  // Stop a minute-long reply while the status line says Writing.
  await box.fill("slow");
  await box.press("Enter");
  await expect(page.getByText("Working on it", { exact: true })).toBeVisible();
  await expect(statusRegion(/^Writing$/)).toHaveCount(1);
  await expect(page.getByText(/^Writing· \d+s$/)).toBeVisible();
  // The two finished replies have Copy, and the running one doesn't yet.
  await expect(page.getByRole("button", { name: /^(Copy|Copied)$/ })).toHaveCount(2);
  // While the agent works, clearing the draft should hide Send and leave Stop available.
  await box.fill("Not yet");
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await box.fill("");
  await expect(page.getByRole("button", { name: "Send" })).toBeHidden();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await expect(page.getByText(", done.")).toHaveCount(0);
  // “Stopped” appears both on screen and in the screen reader announcement.
  await expect(page.getByText("Stopped", { exact: true })).toHaveCount(2);

  // The chat is in the list, newest first.
  await expect(
    page.getByRole("list", { name: "Chats" }).getByRole("listitem").first(),
  ).toContainText("Say pong, please");

  // After reload, the steps fold again. The earlier reply with just a thought and an answer stays open.
  await box.fill("Not sent yet");
  await page.reload();
  await expect(box).toHaveValue("Not sent yet");
  await summary.click();
  await expect(doneSteps).toHaveText([/^Read\s*answer\.ts/, /^Ran\s*bun test/]);
  await expect(thought).toBeVisible();
});
