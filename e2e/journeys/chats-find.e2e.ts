import { chatsTest as test, expect, layout } from "../support/fixtures.js";

const TURNS = 45;
/** These messages contain the search term. The first loads only after the chat opens. */
const WORDS = new Map([
  [1, "Where is the harbor map?"],
  [40, "The Harbor opens at nine"],
  [TURNS, "Close the harbor, then list harbor fees"],
]);

test(
  "moves between matches throughout a long chat, including the unloaded first message",
  layout,
  async ({ page, nido }) => {
    // Allow time to send 45 messages and wait for the agent to finish during setup.
    test.slow();
    const chats = `/v1/nests/${nido.personal.id}/chats/threads`;
    const message = (turn: number) => ({
      key: crypto.randomUUID(),
      text: WORDS.get(turn) ?? `Message ${turn}`,
    });
    const started = await page.request.post(chats, {
      data: {
        folder: nido.at("resources"),
        choice: { agent: "fake", model: null, effort: null, mode: null },
        message: message(1),
      },
    });
    expect(started.ok(), await started.text()).toBe(true);
    const { thread } = (await started.json()) as { thread: { id: string } };
    for (let turn = 2; turn <= TURNS; turn++) {
      const sent = await page.request.post(`${chats}/${thread.id}/messages`, {
        data: message(turn),
      });
      expect(sent.ok(), await sent.text()).toBe(true);
    }
    await expect
      .poll(
        async () => {
          const answer = await page.request.get(`${chats}/${thread.id}/timeline?limit=200`);
          const { turns } = (await answer.json()) as { turns: { endedAt: string | null }[] };
          return turns.filter(({ endedAt }) => endedAt !== null).length;
        },
        { timeout: 60_000 },
      )
      .toBe(TURNS);

    await page.goto(`${nido.nestPath}/chats/${thread.id}`);
    const bubble = (turn: number) =>
      page.locator("p[data-row-id]").filter({ hasText: WORDS.get(turn)! });
    await expect(bubble(TURNS)).toBeInViewport();
    await expect(bubble(1)).toHaveCount(0);

    const box = page.getByRole("textbox", { name: "Message Fake agent" });
    const search = page.getByRole("search");
    const field = search.getByRole("textbox", { name: "Search text" });
    const phone = (page.viewportSize()?.width ?? 1280) < 640;
    await box.fill("A draft to keep");
    if (phone) {
      await page.getByRole("button", { name: "More actions" }).last().click();
      await page.getByRole("menuitem", { name: "Search" }).click();
    } else {
      await box.focus();
      await page.keyboard.press("ControlOrMeta+f");
    }
    await expect(field).toBeFocused();
    if (phone) {
      // The bar sits below the title row, and the message box stays in view.
      const more = page.getByRole("button", { name: "More actions" }).last();
      const [bar, title] = [(await search.boundingBox())!, (await more.boundingBox())!];
      expect(bar.width).toBe(page.viewportSize()!.width);
      expect(bar.y).toBeGreaterThanOrEqual(title.y + title.height);
      await expect(box).toBeInViewport();
    }

    const marks = page.locator("[data-find-match]");
    const current = page.locator('[data-find-match="current"]');
    /** Check whether the current highlight fits inside the visible message for `turn`. */
    const isOn = async (turn: number) => {
      const [mark, row] = [await current.boundingBox(), await bubble(turn).boundingBox()];
      if (!mark || !row) return false;
      const inside = mark.x >= row.x && mark.x + mark.width <= row.x + row.width;
      return inside && mark.y >= row.y && mark.y + mark.height <= row.y + row.height;
    };
    await field.fill("harbor");
    await expect(search.getByText(/^\d\/4$/)).toBeVisible();
    await field.press("Escape");
    await expect(search).toHaveCount(0);
    await expect(marks).toHaveCount(0);
    if (phone)
      await expect(page.getByRole("button", { name: "More actions" }).last()).toBeFocused();
    else await expect(box).toBeFocused();

    // F3 restores the previous search.
    await page.keyboard.press("F3");
    await expect(field).toHaveValue("harbor");
    const count = search.getByText(/^\d\/4$/);
    await expect(count).toBeVisible();
    // Advance to the last match from any starting point.
    await expect(async () => {
      if ((await count.textContent()) !== "4/4") await field.press("Enter");
      await expect(count).toHaveText("4/4", { timeout: 500 });
    }).toPass();
    await expect(bubble(TURNS)).toBeInViewport();
    await expect.poll(() => isOn(TURNS)).toBe(true);

    // The match at the end of the chat stays in view while new replies arrive below it.
    for (let turn = TURNS + 1; turn <= TURNS + 8; turn++) {
      const sent = await page.request.post(`${chats}/${thread.id}/messages`, {
        data: message(turn),
      });
      expect(sent.ok(), await sent.text()).toBe(true);
    }
    await expect(page.getByText(`Message ${TURNS + 8}`, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /Latest message$/ })).toBeVisible();
    await expect(bubble(TURNS)).toBeInViewport();
    await expect.poll(() => isOn(TURNS)).toBe(true);

    // Wrapping to the first match loads the first message in the chat.
    await field.press("Enter");
    await expect(count).toHaveText("1/4");
    await expect(bubble(1)).toBeInViewport();
    // Only matches in and near the visible part have marks.
    await expect(marks).toHaveCount(1);
    await expect.poll(() => isOn(1)).toBe(true);
    await expect(page.getByText("Match 1 of 4")).toBeAttached();

    await search.getByRole("button", { name: "Find next" }).click();
    await expect(count).toHaveText("2/4");
    await expect(bubble(40)).toBeInViewport();
    await page.keyboard.press("F3");
    await expect(count).toHaveText("3/4");
    await page.keyboard.press("Shift+F3");
    await expect(count).toHaveText("2/4");

    await field.fill("harbour");
    await expect(search.getByText("0/0")).toBeVisible();
    await expect(search.getByRole("button", { name: "Find next" })).toBeDisabled();
    await search.getByRole("button", { name: "Close search" }).click();
    await expect(box).toHaveValue("A draft to keep");
  },
);
