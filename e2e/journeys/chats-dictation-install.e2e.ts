import { chatsDictationInstallTest as test, expect, layout } from "../support/fixtures.js";
import { pressAndHold } from "../support/workspace.js";

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test(
  "installs dictation, dictates, and removes the model",
  layout,
  async ({ page, nido, hasTouch }) => {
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

    const openMenu = () =>
      hasTouch
        ? pressAndHold(page, button("Dictate"))
        : button("Dictate").click({ button: "right" });
    const inMenu = (model: string) => page.getByRole("menuitemradio", { name: model });
    const settings = page.getByRole("dialog", { name: "Settings" });
    const openSettings = async () => {
      await openMenu();
      await page.getByRole("menuitem", { name: "Dictation settings" }).click();
      await expect(settings.getByRole("heading", { name: "Dictation" })).toBeInViewport();
    };
    await openSettings();
    // Get a second model and switch to it.
    await settings.getByRole("button", { name: "Get other-model" }).click();
    const use = settings.getByRole("button", { name: "Use other-model" });
    await expect(use).toBeVisible({ timeout: 60_000 });
    // The button ignores clicks for 500ms after its label changes so a double-click
    // can't trigger two actions.
    await page.waitForTimeout(600);
    await use.click();
    await expect(settings.getByRole("button", { name: "Use sample-model" })).toBeVisible();
    // Switch back from the menu on Dictate, then reopen it with the keyboard.
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    await openMenu();
    await expect(inMenu("other-model")).toBeChecked();
    // Opening a model's card must leave the current model selected.
    const facts = page.getByRole("tooltip");
    const sample = inMenu("sample-model");
    await (hasTouch ? pressAndHold(page, sample) : sample.hover());
    await expect(facts).toContainText("Correct words in English tests");
    await expect(inMenu("other-model")).toBeChecked();
    await inMenu("sample-model").click({ position: { x: 20, y: 10 } });
    await button("Dictate").press("Shift+F10");
    await expect(inMenu("sample-model")).toBeChecked();
    await page.keyboard.press("ArrowDown");
    await expect(facts).toContainText("Correct words in English tests");
    // The first Escape closes the card. The second closes the menu.
    await page.keyboard.press("Escape");
    await expect(facts).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(button("Dictate")).toBeFocused();
    await openSettings();
    // The list in Settings opens the same card, and Escape closes only the card.
    const listed = settings.getByText("sample-model", { exact: true });
    await (hasTouch ? listed.tap() : listed.hover());
    await expect(facts).toContainText("Correct words in English tests");
    await page.keyboard.press("Escape");
    await expect(facts).toBeHidden();
    await expect(settings).toBeVisible();
    const remove = async (model: string) => {
      await settings.getByRole("button", { name: `About ${model}` }).click();
      const details = page.getByRole("dialog", { name: `About ${model}` });
      await details.getByRole("button", { name: "Remove", exact: true }).click();
    };
    await remove("other-model");
    const first = page.getByRole("dialog", { name: "Remove other-model?" });
    await first.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(first).toBeHidden();
    await expect(settings.getByRole("button", { name: "Get other-model" })).toBeVisible();
    await expect(settings.getByText("In use")).toBeVisible();
    await remove("sample-model");
    const asking = page.getByRole("dialog", { name: "Remove dictation?" });
    await asking.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(asking).toBeHidden();
    await expect(settings.getByRole("button", { name: "Get sample-model" })).toBeVisible();
    // A closing dialog takes the first Escape. Wait for focus to return to the info button.
    await expect(settings.getByRole("button", { name: "About sample-model" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    // Dictate ignores clicks for 500ms after dictation stops. A fast run can return from Settings before then, so we wait.
    await page.waitForTimeout(600);
    await button("Dictate").click();
    await expect(card).toContainText("Not installed");
  },
);
