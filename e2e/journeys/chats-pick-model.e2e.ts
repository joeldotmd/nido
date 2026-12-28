import { chatsTest as test, expect } from "../support/fixtures.js";

test("switches models in a chat and reuses the recent choice in a new chat", async ({
  page,
  nido,
}) => {
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const menu = page.getByRole("dialog", { name: "Agent and model" });
  /** Models recorded for each turn, oldest first. */
  const models = async () => {
    const chat = new URL(page.url()).pathname.split("/").at(-1);
    const timeline = await page.request.get(
      `/v1/nests/${nido.personal.id}/chats/threads/${chat}/timeline`,
    );
    const { turns }: { turns: { id: string; model: string | null }[] } = await timeline.json();
    return turns.toSorted((a, b) => a.id.localeCompare(b.id)).map(({ model }) => model);
  };

  // Send a message first so the agent can report its models.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await box.fill("Say pong, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();

  // The empty box must stay expanded so focus can return to the model button.
  await box.click();
  const model = page.getByRole("button", { name: /^Model: / });
  await model.click();
  await expect(menu).toBeVisible();
  // An immediate check can pass while the menu is briefly hidden before it reopens.
  await model.click();
  await page.waitForTimeout(500);
  await expect(menu).toBeHidden();
  await box.click();
  await model.click();
  await menu.getByRole("button", { name: "Mini" }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Model: Mini" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Message/ })).toBeFocused();
  await box.fill("Again, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toHaveCount(2);
  await expect.poll(async () => (await models()).at(-1)).toBe("mini");

  // Mini should now appear under Recent in a new chat.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await page.getByRole("button", { name: "Agent and model" }).click();
  await menu
    .getByRole("group", { name: "Recent" })
    .getByRole("button", { name: "Fake agent · Mini" })
    .click();
  await box.fill("Once more, please");
  await expect(page.getByRole("button", { name: "Model: Mini" })).toBeVisible();
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await expect.poll(models).toEqual(["mini"]);
});
