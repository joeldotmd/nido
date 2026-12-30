import type { Locator, Page } from "@playwright/test";
import { chatsTest as test, expect, layout } from "../support/fixtures.js";
import { explorerItem, openSidebar } from "../support/workspace.js";

const TURNS = 45;

/** A message's bubble; the chat's tab and breadcrumb can have the same text. */
const bubble = (page: Page, text: string) =>
  page.locator("p[data-row-id]").filter({ hasText: new RegExp(`^${text}$`) });

/** How far a message's bubble is from the window's top. */
const topOf = async (page: Page, text: string) =>
  (await bubble(page, text).boundingBox())?.y ?? Number.NaN;

/** The wheel event stops scroll restoration. `scrollIntoView` alone doesn't. */
const scrollTo = (row: Locator) =>
  row.evaluate((element) => {
    element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    element.scrollIntoView();
  });

test(
  "opens a long chat at its end and loads older messages while the line you read stays put",
  layout,
  async ({ page, nido }) => {
    // Setup sends 45 messages and waits for the agent to finish before opening the chat.
    test.slow();
    const chats = `/v1/nests/${nido.personal.id}/chats/threads`;
    const started = await page.request.post(chats, {
      data: {
        folder: nido.at("resources"),
        choice: { agent: "fake", model: null, effort: null, mode: null },
        message: { key: crypto.randomUUID(), text: "Message 1" },
      },
    });
    expect(started.ok(), await started.text()).toBe(true);
    const { thread } = (await started.json()) as { thread: { id: string } };
    for (let turn = 2; turn <= TURNS; turn++) {
      const sent = await page.request.post(`${chats}/${thread.id}/messages`, {
        data: { key: crypto.randomUUID(), text: `Message ${turn}` },
      });
      expect(sent.ok(), await sent.text()).toBe(true);
    }
    await expect
      .poll(
        async () => {
          const answer = await page.request.get(`${chats}/${thread.id}/timeline?limit=3`);
          const { items } = (await answer.json()) as { items: { kind: string; text?: string }[] };
          const head = await page.request.get(`${chats}/${thread.id}`);
          const { thread: now } = (await head.json()) as { thread: { state: string } };
          const asked = items.some(({ text }) => text === `Message ${TURNS}`);
          return `${now.state} ${asked ? items[0]?.kind : ""}`;
        },
        { timeout: 60_000 },
      )
      .toBe("idle reply-text");

    await page.goto(`${nido.nestPath}/chats/${thread.id}`);
    const last = bubble(page, `Message ${TURNS}`);
    await expect(last).toBeInViewport();
    await expect(bubble(page, "Message 1")).toHaveCount(0);

    // This message is in the first batch, close enough to the top to load the next one.
    const reading = `Message ${TURNS - 14}`;
    await scrollTo(bubble(page, reading));
    await expect(bubble(page, reading)).toBeInViewport();
    const before = await topOf(page, reading);
    await expect(bubble(page, `Message ${TURNS - 26}`)).toBeAttached();
    expect(Math.abs((await topOf(page, reading)) - before)).toBeLessThan(2);

    // Switch tabs mid-chat. Going back shows the rows already loaded, at the same place.
    const first = bubble(page, "Message 1");
    if ((page.viewportSize()?.width ?? 1280) >= 1024) {
      await openSidebar(page);
      await explorerItem(page, "resources").click({ modifiers: ["ControlOrMeta"] });
      await expect(last).toHaveCount(0);
      await page.getByRole("tab", { name: "Message 1", exact: true }).click();
      await expect
        .poll(async () => Math.abs((await topOf(page, reading)) - before))
        .toBeLessThan(2);
      await expect(first).toHaveCount(0);
    }

    await expect(async () => {
      await scrollTo(page.locator("p[data-row-id]").first());
      await expect(first).toBeInViewport({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    for (const turn of [1, 2, 14, 15, 30, 31, TURNS]) {
      await expect(bubble(page, `Message ${turn}`)).toHaveCount(1);
    }
  },
);
