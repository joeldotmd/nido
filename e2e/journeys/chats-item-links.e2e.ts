import { mkdir, rm, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { chatsTest as test, expect, layout, type ChatsNido } from "../support/fixtures.js";

/** Starts a chat in the software project with the message `text`, which names a fake reply. */
async function startChat(page: Page, nido: ChatsNido, text: string) {
  const started = await page.request.post(`/v1/nests/${nido.personal.id}/chats/threads`, {
    data: {
      folder: nido.at("projects", "software-project"),
      choice: { agent: "fake", model: null, effort: null, mode: null },
      message: { key: crypto.randomUUID(), text },
    },
  });
  expect(started.ok(), await started.text()).toBe(true);
  const { thread } = (await started.json()) as { thread: { id: string } };
  return thread;
}

test("opens links to items in Nido, at the heading or line they name", async ({ page, nido }) => {
  const project = (...parts: string[]) => nido.at("projects", "software-project", ...parts);
  await mkdir(project("src"), { recursive: true });
  await writeFile(project("src", "timer.ts"), "// The timer\n\nconst LIMIT = 30;\n");
  const thread = await startChat(page, nido, "links");
  const link = (name: string) => page.getByRole("link", { name, exact: true });

  await page.goto(`${nido.nestPath}/chats/${thread.id}`);
  await expect(link("release guide")).toHaveAttribute("target", "_blank");
  await link("Roadmap").click();
  await expect(page).toHaveURL(/\/p\/roadmap-md-[^/]*#upcoming-milestones$/);
  await expect(page.getByRole("heading", { name: "Upcoming Milestones" })).toBeInViewport();

  await page.goBack();
  await link("timer.ts").click();
  await expect(page).toHaveURL(/#L3$/);
  // The viewer draws its selection itself, at the line's height.
  const line = page.locator(".cm-line", { hasText: "const LIMIT = 30;" });
  const selection = page.locator(".cm-selectionBackground");
  await expect(selection).toHaveCount(1);
  const top = async (part: typeof line) => Math.round((await part.boundingBox())!.y);
  expect(Math.abs((await top(selection)) - (await top(line)))).toBeLessThanOrEqual(2);

  // Ctrl or ⌘ opens a tab of Nido and keeps the chat's, in the same browser tab.
  await page.goBack();
  await link("Decisions").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByRole("tab", { name: "decisions" })).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);

  await page.getByRole("tab", { name: "links" }).click();
  await link("notes").click();
  await expect(page.getByText(/Nothing in this Nest has this address/)).toBeVisible();
});

test(
  "shows cards and chips for what a reply wrote, as the items are now",
  layout,
  async ({ page, nido }) => {
    const thread = await startChat(page, nido, "write-pages");
    const plan = nido.at("projects", "software-project", "planning", "launch-plan", "page.md");
    const cards = page.locator("[data-item-card]");

    await page.goto(`${nido.nestPath}/chats/${thread.id}`);
    // The card in the text, then the other page the reply wrote.
    await expect(cards).toHaveText([/^Launch plan.*\+5 −0/, /^milestones\.md.*\+4 −0/]);
    await expect(page.getByRole("link", { name: "Milestones", exact: true })).toBeVisible();
    // A link's words are selected with its sentence, also on a touch screen.
    const sentence = page.locator("p", { hasText: "Each step is in" });
    const selected = await sentence.evaluate((paragraph) => {
      getSelection()!.selectAllChildren(paragraph);
      const text = getSelection()!.toString();
      getSelection()!.removeAllRanges();
      return text.trim();
    });
    expect(selected).toBe("Each step is in Milestones, and the timer stops after 30 minutes.");
    const chip = page.getByRole("link", { name: "countdown.ts 3 lines added, 0 lines removed" });
    await chip.hover();
    await expect(page.getByRole("tooltip")).toContainText(
      "projects/software-project/src/countdown.ts",
    );

    await writeFile(plan, "---\ntitle: Spring launch\n---\n\nWe launch in May.\n");
    await expect(cards.first()).toContainText("Spring launch");
    await rm(nido.at("projects", "software-project", "planning", "milestones.md"));
    await expect(cards.last()).toContainText("Moved or deleted");

    await chip.click();
    await expect(page.locator(".cm-line", { hasText: "const LIMIT = 30;" })).toBeVisible();
  },
);
