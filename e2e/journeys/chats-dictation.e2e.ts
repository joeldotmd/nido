import { chatsDictationTest as test, expect, layout } from "../support/fixtures.js";

// Use Chromium's fake microphone and grant access without a prompt.
test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("keeps, discards, and sends dictated text", layout, async ({ page, nido }) => {
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  // The box ignores clicks for 500ms after Dictate replaces Stop dictating or vice versa.
  const pastDoubleClick = () => page.waitForTimeout(600);
  const dictate = async () => {
    await pastDoubleClick();
    const heard = page.waitForResponse(/\/v1\/chats\/speech\/dictations\/[^/]+\/sound$/);
    await button("Dictate").click();
    await expect(button("Stop dictating")).toBeVisible();
    expect((await heard).status()).toBe(200);
    await pastDoubleClick();
  };

  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await box.fill("Typed first.");
  await dictate();
  await expect(box).toBeHidden();
  await button("Stop dictating").click();
  await expect(box).toHaveValue("Typed first. Dictated words.");

  await dictate();
  await button("Discard dictation").click();
  await expect(box).toHaveValue("Typed first. Dictated words.");

  await dictate();
  await button("Send").click();
  await expect(page.getByText("pong", { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("paragraph")
      .filter({ hasText: /^Typed first\. Dictated words\. Dictated words\.$/ }),
  ).toBeVisible();
  await expect(box).toHaveValue("");

  // Sending the first message opened the chat. Dictate a reply in its own message box.
  await dictate();
  await button("Stop dictating").click();
  await expect(box).toHaveValue("Dictated words.");
});
