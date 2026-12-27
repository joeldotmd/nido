import type { Page } from "@playwright/test";
import { chatsInstallTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test("installs an agent from an empty chat, step by step, and keeps the typed message", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await page
    .getByRole("tablist", { name: "Left panel views" })
    .getByRole("tab", { name: "Chats" })
    .click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();

  // No agent is installed: the card offers them, and Send stays off.
  const card = page.getByRole("region", { name: "Available agents" });
  await expect(card.getByText("Install an agent to get started.")).toBeVisible();
  const chip = page.getByRole("button", { name: "Agent and model" });
  await expect(chip).toHaveText("Agent");
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await box.fill("Say pong, please");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();

  // Picking the logo opens its install row: its own program is here, so the adapter is all it needs.
  await card.getByRole("button", { name: "Claude Agent" }).click();
  await expect(card.getByText("Use your existing Claude Code installation.")).toBeVisible();
  await card.getByRole("button", { name: "Install" }).click();

  // Each step as the service plays it, from the ACP Registry and npm on this computer.
  await expect(card.getByText(/^Installing · \d+s$/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(card.getByText("Version 0.119.2")).toBeVisible();
  await expect(card.getByText("Claude Agent is ready.")).toBeVisible({ timeout: 30_000 });

  // It becomes the chat's agent: Send turns on, with the message still there.
  await expect(chip).toHaveText("Claude Agent");
  const named = page.getByRole("textbox", { name: "Message Claude Agent" });
  await expect(named).toHaveValue("Say pong, please");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();

  // The agent menu now shows its logo at full strength.
  await chip.click();
  await expect(
    page
      .getByRole("dialog", { name: "Agent and model" })
      .getByRole("button", { name: "Claude Agent" }),
  ).toHaveAccessibleDescription("Installed");
});

/** Tells the page it's hidden or shown, as a switch to another window does. */
async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate(
    (state) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange"));
    },
    hidden ? "hidden" : "visible",
  );
}

/** Installs Claude Agent as an agent would, through the API, and waits until it's installed. */
async function installElsewhere(page: Page): Promise<void> {
  const agents = "/v1/chats/agents";
  expect((await page.request.post(`${agents}/claude-code/install`, { data: {} })).ok()).toBe(true);
  await expect
    .poll(
      async () => {
        const list: { agents: { id: string; adapter: { state: string } | null }[] } = await (
          await page.request.get(agents)
        ).json();
        return list.agents.find(({ id }) => id === "claude-code")?.adapter?.state;
      },
      { timeout: 30_000 },
    )
    .toBe("installed");
}

/** An empty chat in the sample Home, showing the card for adding agents. */
async function emptyChat(page: Page, nestPath: string) {
  await page.goto(nestPath);
  await openSidebar(page);
  await page
    .getByRole("tablist", { name: "Left panel views" })
    .getByRole("tab", { name: "Chats" })
    .click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const card = page.getByRole("region", { name: "Available agents" });
  await expect(card.getByText("Install an agent to get started.")).toBeVisible();
  return card;
}

test("Install for an agent installed while the window followed nothing ends its row", async ({
  page,
  nido,
}) => {
  const card = await emptyChat(page, nido.nestPath);
  // Hidden, the window follows no install events, so it never hears of the install elsewhere.
  await setHidden(page, true);
  await installElsewhere(page);
  await card.getByRole("button", { name: "Claude Agent" }).click();
  await expect(card.getByText("Use your existing Claude Code installation.")).toBeVisible();
  await card.getByRole("button", { name: "Install" }).click();

  // The service answers once its version check is done: installed, with no event to follow. The
  // row ends there: no step, timer or Cancel, and nothing left to install.
  await expect(card.getByText(/^Installing · \d+s$/)).toBeHidden();
  await expect(card.getByText("Finding the latest version…")).toBeHidden();
  await expect(card.getByRole("button", { name: "Cancel" })).toBeHidden();
  await expect(card.getByRole("button", { name: "Install" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Agent and model" })).toHaveText("Claude Agent");
  await page.getByRole("textbox", { name: "Message Claude Agent" }).fill("Say pong, please");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
});

test("a window shown again loads the agents list, so an agent installed meanwhile is ready", async ({
  page,
  nido,
}) => {
  const card = await emptyChat(page, nido.nestPath);
  await setHidden(page, true);
  await installElsewhere(page);
  await expect(card).toBeVisible();

  await setHidden(page, false);
  await expect(card).toBeHidden();
  await expect(page.getByRole("button", { name: "Agent and model" })).toHaveText("Claude Agent");
});
