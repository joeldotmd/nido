import { chatsTest as test, expect, layout } from "../support/fixtures.js";
import { startChat } from "../support/chats.js";

test(
  "an offline message survives a reload and appears once after reconnecting",
  layout,
  async ({ page, nido }) => {
    // A new chat and a reload can take most of a minute on a busy computer.
    test.slow();
    await page.goto(nido.nestPath);
    await startChat(page, nido.at("resources"), "reply");
    await expect(page.getByText("pong", { exact: true })).toBeVisible();

    const messages = /\/chats\/threads\/[^/]+\/messages$/;
    let tries = 0;
    await page.route(messages, (route) => {
      tries += 1;
      return route.abort("internetdisconnected");
    });
    const box = page.getByRole("textbox", { name: "Message Fake agent" });
    await box.fill("steps");
    await box.press("Enter");
    const waiting = page.getByRole("group", { name: "Waiting message, steps" });
    await expect(waiting).toContainText("Waiting to send: no connection");
    await expect(box).toHaveValue("");

    await page.reload();
    await expect(waiting).toContainText("Waiting to send: no connection");
    const before = tries;
    await expect.poll(() => tries).toBeGreaterThan(before);

    await page.unroute(messages);
    await expect(waiting).toHaveCount(0);
    const sent = page.getByRole("paragraph").filter({ hasText: /^steps$/ });
    await expect(sent).toHaveCount(1);
    // The turn appears in the timeline only after it ends.
    await expect(page.getByText("The tests pass.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
    const chat = page.url().split("/").at(-1);
    const stored = async () => {
      const answer = await page.request.get(
        `/v1/nests/${nido.personal.id}/chats/threads/${chat}/timeline?limit=50`,
      );
      const { items } = (await answer.json()) as { items: { kind: string; text?: string }[] };
      return items.filter(({ kind, text }) => kind === "message" && text === "steps").length;
    };
    await expect.poll(stored).toBe(1);
  },
);
