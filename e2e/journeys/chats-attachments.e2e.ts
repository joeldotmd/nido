import { chatsTest as test, expect } from "../support/fixtures.js";
import { startChat } from "../support/chats.js";

/** A one-pixel PNG. */
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("attaches files, uses Undo send in the queue, resends, and opens a file after reload", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await startChat(page, nido.at("resources"), "slow");
  await expect(page.getByText("Working on it", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });

  const picking = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files or images" }).click();
  await (
    await picking
  ).setFiles([
    { name: "pixel.png", mimeType: "image/png", buffer: pixel },
    { name: "sales.csv", mimeType: "text/csv", buffer: Buffer.from("month,total\nMay,3\n") },
  ]);
  const inBox = page.getByRole("list", { name: "Attached files" }).getByRole("listitem");
  await expect(inBox).toHaveCount(2);

  // Queue the files without text while the agent works. Undo send returns them to the box.
  await page.getByRole("button", { name: "Send" }).click();
  const waiting = page.getByRole("group", { name: "Waiting message, pixel.png, sales.csv" });
  await expect(waiting).toBeVisible();
  await expect(inBox).toHaveCount(0);
  await waiting.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Undo send" }).click();
  await expect(inBox).toHaveCount(2);
  await expect(waiting).toBeHidden();

  const box = page.getByRole("textbox", { name: "Message Fake agent" });
  await box.fill("reply");
  await box.press("Enter");
  await expect(inBox).toHaveCount(0);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("pong", { exact: true })).toBeVisible();

  // After a reload, the picture loads from the Nest.
  await page.reload();
  const picture = page.getByRole("button", { name: /^pixel\.png, PNG/ }).locator("img");
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: /^sales\.csv, CSV/ }).click();
  await expect(page.getByText("May,3")).toBeVisible();
});
