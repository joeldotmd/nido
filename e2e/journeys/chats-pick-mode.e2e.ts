import { chatsTest as test, expect } from "../support/fixtures.js";

test("applies mode changes and remembers approval for Bypass permissions per chat", async ({
  page,
  nido,
}) => {
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const mode = (name: string) => page.getByRole("button", { name: `Mode, ${name}`, exact: true });
  const row = (name: RegExp) => page.getByRole("menuitemradio", { name });
  const warning = page.getByText("Fake agent is bypassing permissions");
  const question = page.getByRole("dialog", { name: "Bypass permissions" });
  /** The mode of each turn, oldest first. */
  const modes = async () => {
    const chat = new URL(page.url()).pathname.split("/").at(-1);
    const timeline = await page.request.get(
      `/v1/nests/${nido.personal.id}/chats/threads/${chat}/timeline`,
    );
    const answer: { turns: { id: string; mode: string | null }[] } = await timeline.json();
    return answer.turns.toSorted((a, b) => a.id.localeCompare(b.id)).map((turn) => turn.mode);
  };

  // Send a message first so the agent can report its modes.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await box.fill("Say pong, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();

  await box.click();
  await mode("Standard").click();
  await row(/^Plan/).click();
  await expect(mode("Plan")).toBeVisible();
  await expect(box).toBeFocused();
  await box.press("Shift+Tab");
  await expect(mode("Auto")).toBeVisible();
  await expect(box).toBeFocused();
  await box.fill("Again, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toHaveCount(2);
  await expect.poll(async () => (await modes()).at(-1)).toBe("auto");

  await box.click();
  await mode("Auto").click();
  await row(/^Bypass permissions/).click();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(mode("Auto")).toBeVisible();
  await mode("Auto").click();
  await row(/^Bypass permissions/).click();
  await question.getByRole("button", { name: "Allow access" }).click();
  await expect(warning).toBeVisible();
  await expect(mode("Bypass permissions")).toBeVisible();

  // The chat keeps the mode and the approval after a reload.
  await page.reload();
  await expect(warning).toBeVisible();
  await box.click();
  await mode("Bypass permissions").click();
  await row(/^Standard/).click();
  await expect(warning).toBeHidden();
  await mode("Standard").click();
  await row(/^Bypass permissions/).click();
  await expect(warning).toBeVisible();
  await expect(question).toBeHidden();

  // A new chat asks again.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await box.click();
  await mode("Standard").click();
  await row(/^Bypass permissions/).click();
  await question.getByRole("button", { name: "Allow access" }).click();
  await expect(warning).toBeVisible();
  await box.fill("Once more, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await expect(warning).toBeVisible();
  await expect.poll(modes).toEqual(["bypassPermissions"]);
});
