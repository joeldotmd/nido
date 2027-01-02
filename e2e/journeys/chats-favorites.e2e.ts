import { chatsTest as test, expect } from "../support/fixtures.js";

test("applies a favorite in a new chat and syncs its removal", async ({ browser, page, nido }) => {
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const menu = page.getByRole("dialog", { name: "Agent and model" });
  const model = page.getByRole("button", { name: /^Model: / });

  // Send a message first so the agent can report its models.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await box.fill("Say pong, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await box.click();
  await model.click();
  await menu.getByRole("slider", { name: "Effort" }).press("ArrowLeft");
  await menu.getByRole("button", { name: "Add to favorites" }).click();
  await expect(menu.getByRole("button", { name: "Remove from favorites" })).toBeVisible();

  // Switch models first so the new turn proves the favorite took effect.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  const chip = page.getByRole("button", { name: "Agent and model" });
  await chip.click();
  // The menu can open on Favorites, so go to the agent's models first.
  await menu.getByRole("button", { name: "Fake agent", exact: true }).click();
  await menu.getByRole("button", { name: "Mini", exact: true }).click();
  await menu.getByRole("button", { name: "Favorites", exact: true }).click();
  const favorite = menu.getByRole("group", { name: "Favorites" }).getByRole("button");
  await expect(favorite).toHaveText("Fake agent · Default · Low");
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await favorite.click();
  await expect(menu).toBeHidden();
  await box.fill("Say pong again, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  // The reply can appear before the turn finishes. The timeline lists only finished turns.
  const firstTurn = async () => {
    const chat = new URL(page.url()).pathname.split("/").at(-1);
    const timeline = await page.request.get(
      `/v1/nests/${nido.personal.id}/chats/threads/${chat}/timeline`,
    );
    const { turns }: { turns: object[] } = await timeline.json();
    return turns[0];
  };
  await expect.poll(firstTurn).toMatchObject({ model: "default", effort: "low" });

  // In the chat, the menu opens on the models. Favorites still apply to the next message.
  await box.click();
  await model.click();
  await menu.getByRole("button", { name: "Mini", exact: true }).click();
  await expect(page.getByRole("button", { name: "Model: Mini" })).toBeVisible();
  await menu.getByRole("button", { name: "Favorites", exact: true }).click();
  await favorite.click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: /^Model: Default/ })).toBeVisible();

  // Keep Favorites open in another window to check that removal needs no reload.
  const context = await browser.newContext({ baseURL: nido.webUrl });
  await nido.signIn(context);
  const other = await context.newPage();
  await other.goto(`${nido.nestPath}/chats/new?in=resources`);
  await other.getByRole("button", { name: "Agent and model" }).click();
  const otherMenu = other.getByRole("dialog", { name: "Agent and model" });
  await otherMenu.getByRole("button", { name: "Favorites", exact: true }).click();
  await expect(
    otherMenu.getByRole("group", { name: "Favorites" }).getByRole("button"),
  ).toBeVisible();
  await box.click();
  await model.click();
  await menu.getByRole("button", { name: "Remove from favorites" }).click();
  await expect(otherMenu.getByText("No favorites yet")).toBeVisible();
  await context.close();
});
