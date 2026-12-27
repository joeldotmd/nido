import { chatsTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test("keeps to-do lists after reload and shows progress in each placement @layout", async ({
  page,
  nido,
  request,
}) => {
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

  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const stop = page.getByRole("button", { name: "Stop" });
  const lists = page.getByRole("region", { name: "To-do list" });
  const steps = (list = lists.last()) => list.getByRole("listitem");
  const settings = (set: Record<string, string>) =>
    request.patch(`${nido.webUrl}/v1/settings`, { data: { set } });

  try {
    // The default view shows five steps around the current one. Expand it to see all seven.
    await box.fill("todo-slow");
    await box.press("Enter");
    await expect(page.getByText("Running the tests now.", { exact: true })).toBeVisible();
    const list = lists.last();
    await expect(list.getByText("3 of 7 steps completed")).toBeVisible();
    await expect(list.getByText("1 done above")).toBeVisible();
    await expect(steps()).toHaveText([
      "Done: Find every caller of answer",
      "Done: Change 41 to 42 in answer.ts",
      "In progress: Run the tests",
      "To do: Add a test for the new answer",
      "To do: Run the tests again",
    ]);
    await list.getByRole("button", { name: "Show all 7 steps" }).click();
    await expect(steps()).toHaveCount(7);
    await stop.click();
    await expect(stop).toBeHidden();
    // The stopped reply keeps its list.
    await expect(lists).toHaveCount(1);

    // The todo script completes all seven steps.
    await box.fill("todo");
    await box.press("Enter");
    await expect(page.getByText("All seven steps are done.", { exact: true })).toBeVisible();
    await expect(lists.last().getByText("7 of 7 steps completed")).toBeVisible();
    await expect(lists).toHaveCount(2);

    // After a reload, both replies show their lists as they ended.
    await page.reload();
    await expect(page.getByText("All seven steps are done.", { exact: true })).toBeVisible();
    await expect(lists).toHaveCount(2);
    await expect(lists.first().getByText("3 of 7 steps completed")).toBeVisible();
    await expect(lists.last().getByText("7 of 7 steps completed")).toBeVisible();

    // Collapse the list above the message box, then stop the reply. Its list returns to the reply.
    await settings({ "chats.conversation.todoListPlacement": "above-message-box" });
    await box.fill("todo-slow");
    await box.press("Enter");
    const heading = page.getByRole("button", { name: "3 of 7 steps completed" });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await expect(lists).toHaveCount(3);
    await heading.click();
    await expect(heading).toHaveAttribute("aria-expanded", "false");
    await stop.click();
    await expect(heading).toBeHidden();
    await expect(lists).toHaveCount(3);
    await expect(lists.last().getByText("3 of 7 steps completed")).toBeVisible();

    // The strip and the one-line list show the same count. Only the list expands.
    await settings({
      "chats.conversation.todoListPlacement": "reply-and-strip",
      "chats.conversation.todoListLength": "one-line",
    });
    await box.fill("todo-slow");
    await box.press("Enter");
    const strip = page.getByRole("region", { name: "Current step" });
    await expect(strip).toContainText("Run the tests");
    await expect(strip).toContainText("3 of 7 done");
    const line = lists.last().getByRole("button", { name: /^Run the tests\s*3 of 7 done$/ });
    await expect(line).toBeVisible();
    await line.click();
    await expect(steps()).toHaveCount(7);
    await stop.click();
    await expect(strip).toBeHidden();
  } finally {
    await request.patch(`${nido.webUrl}/v1/settings`, {
      data: {
        unset: ["chats.conversation.todoListPlacement", "chats.conversation.todoListLength"],
      },
    });
  }
});
