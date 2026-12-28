import { chatsTest as test, expect } from "../support/fixtures.js";

test("changes the model and effort level, then reuses a recent model in a new chat", async ({
  page,
  nido,
}) => {
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const menu = page.getByRole("dialog", { name: "Agent and model" });
  /** The model and effort recorded for each turn, oldest first. */
  const turns = async () => {
    const chat = new URL(page.url()).pathname.split("/").at(-1);
    const timeline = await page.request.get(
      `/v1/nests/${nido.personal.id}/chats/threads/${chat}/timeline`,
    );
    const answer: { turns: { id: string; model: string | null; effort: string | null }[] } =
      await timeline.json();
    return answer.turns.toSorted((a, b) => a.id.localeCompare(b.id));
  };
  const models = async () => (await turns()).map(({ model }) => model);

  // Send a message first so the agent can report its models.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await box.fill("Say pong, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toBeVisible();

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
  await expect(menu).toBeVisible();
  // Click the reply to close the menu without giving focus to another control.
  await page.getByText("pong", { exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByRole("button", { name: "Model: Mini" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Message/ })).toBeFocused();
  await box.fill("Again, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toHaveCount(2);
  await expect.poll(async () => (await models()).at(-1)).toBe("mini");

  // Mini has no effort levels. Switch back to Default to check that the slider leaves the menu open.
  await box.click();
  await page.getByRole("button", { name: "Model: Mini" }).click();
  await expect(menu.getByRole("slider", { name: "Effort" })).toHaveCount(0);
  await menu
    .getByRole("group", { name: "Model" })
    .getByRole("button", { name: /^Default/ })
    .click();
  const effort = menu.getByRole("slider", { name: "Effort" });
  await expect(effort).toHaveAttribute("aria-valuetext", "Medium");
  await effort.press("ArrowLeft");
  await expect(effort).toHaveAttribute("aria-valuetext", "Low");
  // The slider previews each level before the mouse button is released.
  const stops = menu.locator('[data-slot="slider-stop"]');
  await stops.first().hover({ force: true });
  await page.mouse.down();
  await stops.last().hover({ force: true });
  await expect(effort).toHaveAttribute("aria-valuetext", "Medium");
  await stops.first().hover({ force: true });
  await expect(effort).toHaveAttribute("aria-valuetext", "Low");
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(box).toBeFocused();
  await box.fill("With less effort, please");
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true })).toHaveCount(3);
  await expect.poll(async () => (await turns()).at(-1)).toMatchObject({ effort: "low" });

  // Mini should now appear under Recent in a new chat.
  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  // The full Effort row should be visible without scrolling in a short window.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Agent and model" }).click();
  await expect(menu.getByRole("group", { name: "Effort" })).toBeInViewport({ ratio: 1 });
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
