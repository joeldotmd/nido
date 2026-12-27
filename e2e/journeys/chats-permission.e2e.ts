import { chatsTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test("answers the agent's permission requests once, from a card above the box", async ({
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
  await page.getByRole("button", { name: /^(Choose folder|Folder: )/ }).click();
  await page.getByRole("menuitem", { name: "Choose folder…" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose folder" });
  await dialog.getByRole("textbox", { name: "Path" }).fill(nido.at("resources"));
  await dialog.getByRole("button", { name: "Choose" }).click();
  await expect(dialog).toBeHidden();

  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const card = page.getByRole("region", { name: "Permission request" });
  const records = page.locator("p").filter({ hasText: /^(Allowed once|Denied):/ });
  // Wait for all summaries before expanding the ones that still hide permission decisions.
  const summaries = page.getByRole("button", { name: /^Worked for / });
  const folded = page.getByRole("button", { name: /^Worked for /, expanded: false });
  const openReplies = async (replies: number) => {
    await expect(summaries).toHaveCount(replies);
    while ((await folded.count()) > 0) await folded.first().click();
  };

  // An edit to a sensitive file inside the folder asks first; Allow once lets it through.
  await box.fill("permission");
  await box.press("Enter");
  await expect(card.getByText("Edit .env", { exact: true })).toBeVisible();
  // The status line says what the agent waits on, and a screen reader hears it.
  await expect(
    page.getByRole("status").filter({ hasText: /^Waiting for permission$/ }),
  ).toHaveCount(1);
  await card.getByRole("button", { name: "Allow once" }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText("done", { exact: true })).toBeVisible();
  await openReplies(1);
  await expect(records).toHaveText(["Allowed once:Edit .env"]);

  // The same edit, denied: the step fails and the reply goes on.
  await box.fill("permission");
  await box.press("Enter");
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(card).toBeHidden();
  await expect(page.getByText(/The edit was refused, so \.env is unchanged\./)).toBeVisible();
  await openReplies(2);
  await expect(records).toHaveText(["Allowed once:Edit .env", "Denied:Edit .env"]);

  // An edit inside the folder to an ordinary file is allowed without asking.
  await box.fill("folder-edit");
  await box.press("Enter");
  await expect(page.locator("p").filter({ hasText: /done$/ })).toHaveCount(3);
  await expect(card).toBeHidden();
  await openReplies(3);
  await expect(records).toHaveCount(2);
});
