import type { Page } from "@playwright/test";
import { chatsTest as test, expect, layout, type ChatsNido } from "../support/fixtures.js";

/** Opens a chat with enough history to scroll a new reply out of view. */
async function openChat(page: Page, nido: ChatsNido) {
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
  for (let turn = 2; turn <= 10; turn++) {
    const sent = await page.request.post(`${chats}/${thread.id}/messages`, {
      data: { key: crypto.randomUUID(), text: `Message ${turn}` },
    });
    expect(sent.ok(), await sent.text()).toBe(true);
  }
  await page.goto(`${nido.nestPath}/chats/${thread.id}`);
}

test(
  "follows a reply at the end, stops when you scroll up, and jumps back to the latest message",
  layout,
  async ({ page, nido }) => {
    await openChat(page, nido);
    await expect(page.getByText("pong", { exact: true })).toHaveCount(10);

    const jump = page.getByRole("button", { name: /Latest message$/ });
    const box = page.getByRole("textbox", { name: "Message Fake agent" });
    const newest = page.getByText("Working on it", { exact: true });
    await expect(jump).toHaveCount(0);

    // The conversation scrolls behind the box, but its last line stays above it
    // even as the box grows.
    const glass = page.locator("[data-message-box]");
    const clearance = async () => {
      const last = await page.getByText("pong", { exact: true }).last().boundingBox();
      return (await glass.boundingBox())!.y - last!.y - last!.height;
    };
    await expect.poll(clearance).toBeGreaterThan(0);
    await box.fill("One\nTwo\nThree\nFour");
    await expect.poll(clearance).toBeGreaterThan(0);
    await box.fill("");

    // Closing the thought at the end should let the chat follow the next reply.
    const thought = page.getByRole("button", { name: /^Thought/ }).last();
    await thought.click();
    await expect(thought).toHaveAttribute("aria-expanded", "true");
    await thought.click();
    await expect(thought).toHaveAttribute("aria-expanded", "false");

    // The fake agent pauses mid-reply for "slow" so we can scroll away while it works.
    await box.fill("slow");
    await box.press("Enter");
    await expect(newest).toBeInViewport();
    await expect(jump).toHaveCount(0);

    await expect(box).toHaveValue("");
    await box.press("Home");
    await expect(newest).not.toBeInViewport();
    await expect(jump).toHaveText(/^Writing· \d+sLatest message$/);
    await box.press("End");
    await expect(newest).toBeInViewport();
    await expect(jump).toHaveCount(0);

    await box.press("PageUp");
    await expect(jump).toBeVisible();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(jump).toHaveText("Latest message");
    await jump.click();
    await expect(newest).toBeInViewport();
    await expect(jump).toHaveCount(0);
  },
);

test(
  "moves a sent message near the top and keeps it there while the reply grows past the screen",
  layout,
  async ({ page, nido, browser }) => {
    await openChat(page, nido);
    await expect(page.getByText("pong", { exact: true })).toHaveCount(10);
    // Its own context, so the two windows don't share the browser's six connections to the API.
    const context = await browser.newContext({ storageState: await page.context().storageState() });
    const other = await context.newPage();
    await other.goto(page.url());
    await expect(other.getByText("pong", { exact: true })).toHaveCount(10);
    const first = other.getByRole("paragraph").filter({ hasText: /^Message 1$/ });
    await other.getByRole("textbox", { name: "Message Fake agent" }).press("Home");
    await expect(first).toBeInViewport();

    const jump = page.getByRole("button", { name: /Latest message$/ });
    const box = page.getByRole("textbox", { name: "Message Fake agent" });
    const message = page.locator("[data-row-id]").filter({ hasText: /^notes/ });
    /** How far the message is below the top edge of the chat. */
    const below = () =>
      message.evaluate((row) => {
        let scroller = row.parentElement!;
        while (!/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
          scroller = scroller.parentElement!;
        }
        return Math.round(row.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
      });

    const toggleFollowing = async () => {
      const saved = page.waitForResponse(
        (answer) => answer.request().method() === "PATCH" && answer.url().includes("/settings"),
      );
      await box.press("Alt+Shift+S");
      expect((await saved).ok()).toBe(true);
    };
    // Without following, the view also holds still when the reply passes the end of the screen.
    await toggleFollowing();

    // The reply to "notes" grows taller than the screen, then folds into a short summary.
    await box.fill("notes");
    await box.press("Enter");
    await expect.poll(below).toBe(24);
    const places = new Set<number>();
    await expect(async () => {
      places.add(await below());
      await expect(page.getByText("All ten notes are done.")).toBeAttached({ timeout: 1 });
    }).toPass({ intervals: [50] });
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
    places.add(await below());
    expect([...places]).toEqual([24]);
    await expect(page.getByText("All ten notes are done.")).toBeInViewport();
    await expect(jump).toHaveCount(0);

    // Only the window that sent the message moves.
    await expect(other.getByText("All ten notes are done.")).toBeAttached();
    await expect(first).toBeInViewport();

    await context.close();

    // Opening the chat again leaves no empty space below the short reply.
    await page.reload();
    const last = page.getByText("All ten notes are done.");
    await expect(last).toBeInViewport();
    await expect
      .poll(async () => {
        const reply = (await last.boundingBox())!;
        const glass = (await page.locator("[data-message-box]").boundingBox())!;
        return glass.y - reply.y - reply.height;
      })
      .toBeLessThan(120);

    // Other journeys share these settings.
    await toggleFollowing();
  },
);
