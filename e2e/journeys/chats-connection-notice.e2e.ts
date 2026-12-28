import { chatsTest as test, expect } from "../support/fixtures.js";
import { openSidebar } from "../support/workspace.js";

test("the connection notice stays above the message box and Close hides it until the next outage", async ({
  page,
  nido,
}) => {
  // Allow extra time for the API to restart.
  test.slow();
  const notice = page.locator('[role="status"]', { hasText: "Unable to connect to the server." });
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await page
    .getByRole("tablist", { name: "Left panel views" })
    .getByRole("tab", { name: "Chats" })
    .click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  const box = page.getByRole("textbox", { name: /^Message/ });
  await box.fill("One line");

  const sitsAbove = async () => {
    const [above, below] = [await notice.boundingBox(), await box.locator("..").boundingBox()];
    expect(above!.y + above!.height).toBeLessThanOrEqual(below!.y);
    expect(below!.y - above!.y - above!.height).toBeLessThan(16);
    expect(above!.x).toBeCloseTo(below!.x, 0);
    expect(above!.width).toBeCloseTo(below!.width, 0);
  };
  await nido.stopApi();
  await expect(notice).toBeVisible();
  await sitsAbove();
  await box.fill("One line\nTwo\nThree\nFour\nFive");
  await sitsAbove();

  // A trial click checks that the last menu item can receive clicks without selecting it.
  await page.getByRole("button", { name: /^Folder: / }).click();
  const item = page.getByRole("menuitem").last();
  await item.click({ trial: true });
  await page.keyboard.press("Escape");
  await expect(item).toBeHidden();

  // The notice moves to the bottom while the maximized left panel hides the chat.
  const atBottom = async () => {
    const gap = () => notice.evaluate((el) => innerHeight - el.getBoundingClientRect().bottom);
    await expect.poll(gap).toBeCloseTo(16, 0);
  };
  const maximize = page
    .getByRole("complementary", { name: "Left panel" })
    .getByRole("button", { name: "Maximize" });
  await maximize.click();
  await expect(box).toBeHidden();
  await expect(notice).toBeVisible();
  await atBottom();
  await maximize.click();
  await expect(box).toBeVisible();
  await expect(sitsAbove).toPass();

  // With Settings open, the notice moves to the bottom. Closing it leaves Settings open.
  await page.keyboard.press("Control+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  await atBottom();
  await notice.locator("button").click();
  await expect(notice).toHaveCount(0);
  await expect(settings).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await expect(notice).toHaveCount(0);

  // The settings stream can return 200 before it sends its first event. Wait for a full JSON
  // response so the page knows the API is back before we stop it again.
  const answered = page.waitForResponse(
    async (response) =>
      response.ok() && Boolean((await response.headerValue("content-type"))?.includes("json")),
    { timeout: 60_000 },
  );
  await nido.startApi();
  await (await answered).finished();
  await nido.stopApi();
  await expect(notice).toBeVisible({ timeout: 30_000 });
  // Reconnecting removes Close while it has focus. The message box should get focus.
  await notice.locator("button").focus();
  await nido.startApi();
  await expect(notice).toHaveCount(0, { timeout: 30_000 });
  await expect(box).toBeFocused();
});
