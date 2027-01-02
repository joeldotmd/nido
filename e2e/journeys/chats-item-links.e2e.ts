import { mkdir, writeFile } from "node:fs/promises";
import { chatsTest as test, expect } from "../support/fixtures.js";

test("opens links to items in Nido, at the heading or line they name", async ({ page, nido }) => {
  const project = (...parts: string[]) => nido.at("projects", "software-project", ...parts);
  await mkdir(project("src"), { recursive: true });
  await writeFile(project("src", "timer.ts"), "// The timer\n\nconst LIMIT = 30;\n");
  const started = await page.request.post(`/v1/nests/${nido.personal.id}/chats/threads`, {
    data: {
      folder: project(),
      choice: { agent: "fake", model: null, effort: null, mode: null },
      message: { key: crypto.randomUUID(), text: "links" },
    },
  });
  expect(started.ok(), await started.text()).toBe(true);
  const { thread } = (await started.json()) as { thread: { id: string } };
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
