import { chatsDictationInstallTest as test, expect, layout } from "../support/fixtures.js";

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("installs dictation and adds speech to a typed draft", layout, async ({ page, nido }) => {
  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const card = page.getByRole("region", { name: "Dictation" });

  await page.goto(`${nido.nestPath}/chats/new?in=resources`);
  await button("Dictate").click();
  await expect(card).toContainText("Not installed");
  // Hold the request until we've typed. The tiny download can finish before we see “Installing”.
  const typed = Promise.withResolvers<void>();
  await page.route("**/sample-model/install", async (route) => {
    await typed.promise;
    await route.continue();
  });
  await card.getByRole("button", { name: "Install" }).click();
  await expect(card).toContainText(/Installing · \d+s/);
  // Keep typing while the speech model downloads.
  await box.fill("Typed first.");
  typed.resolve();
  await expect(card).toContainText("Dictation is ready.", { timeout: 60_000 });
  await expect(card).toBeHidden();

  const heard = page.waitForResponse(/\/v1\/chats\/speech\/dictations\/[^/]+\/sound$/);
  await button("Dictate").click();
  await expect(button("Stop dictating")).toBeVisible();
  expect((await heard).status()).toBe(200);
  // The box ignores clicks for 500ms so a double-click on Dictate won't stop recording.
  await page.waitForTimeout(600);
  await button("Stop dictating").click();
  await expect(box).toHaveValue("Typed first. Dictated words.");
});
