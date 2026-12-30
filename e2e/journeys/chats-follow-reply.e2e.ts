import { chatsTest as test, expect, layout } from "../support/fixtures.js";

test(
  "follows a reply at the end, stops when you scroll up, and jumps back to the latest message",
  layout,
  async ({ page, nido }) => {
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
    // Give the chat enough history to scroll the new reply out of view.
    for (let turn = 2; turn <= 10; turn++) {
      const sent = await page.request.post(`${chats}/${thread.id}/messages`, {
        data: { key: crypto.randomUUID(), text: `Message ${turn}` },
      });
      expect(sent.ok(), await sent.text()).toBe(true);
    }
    await page.goto(`${nido.nestPath}/chats/${thread.id}`);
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
