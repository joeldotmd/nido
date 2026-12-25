import type { Page } from "@playwright/test";
import { endOf, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Blocks shown as their source, typed in as plain text, through the real API and Core, on files
 * in the worker's sample Home. Each journey uses a folder of its own.
 */

const PAGE = `# Notes

<hr class="tram">

:::{math}
x = 1
:::

Check in is after four.
`;

const content = (page: Page) => page.locator(".nido-page-content");

test("a block shown as source shows a label with its kind, and no caption", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "source-label", PAGE);
  const labels = content(page).locator(".nido-source-kind");
  await expect(labels).toHaveText(["HTML", "Math"]);
  await expect(content(page)).not.toContainText("Shown as source");
  // A closed fence shows its body only.
  await expect(content(page)).not.toContainText(":::{math}");
});

test("typing in HTML and in a fence's body saves exactly what's typed, the fence's lines kept", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "source-typing", PAGE);
  await endOf(page, '<hr class="tram">');
  await page.keyboard.press("Enter");
  await page.keyboard.type('<hr class="bus">');
  await expect
    .poll(() => saved(page, file))
    .toMatch(
      /<hr class="tram">\n<hr class="bus">\n\n(?:<!--[^\n]*-->\n)?:::\{math\}\nx = 1\n:::\n/u,
    );

  await endOf(page, "x = 1");
  await page.keyboard.type(" + y");
  await expect.poll(() => saved(page, file)).toMatch(/:::\{math\}\nx = 1 \+ y\n:::\n/u);

  await page.reload();
  await expect(content(page).locator(".nido-source-kind")).toHaveText(["HTML", "Math"]);
  await expect(content(page)).toContainText("x = 1 + y");
});

test("a line that would end its fence isn't saved, and the Page says writing it would change other text", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "source-refused", PAGE);
  await endOf(page, "x = 1");
  await page.keyboard.press("Enter");
  await page.keyboard.type(":::", { delay: 40 });
  await expect(page.locator(".nido-not-saved-tag")).toHaveText("Not saved");
  await expect(page.getByText("Saving would have changed other parts of the file.")).toBeVisible();
  await expect(page.getByText(/edited this block at the same time/u)).toHaveCount(0);
  await expect(content(page).locator(".nido-opaque").last()).toContainText(":::");

  // Taken back, the block saves.
  for (let key = 0; key < 4; key += 1) await page.keyboard.press("Backspace");
  await page.keyboard.type(" + y");
  await expect.poll(() => saved(page, file)).toMatch(/:::\{math\}\nx = 1 \+ y\n:::\n/u);
  await expect(page.locator(".nido-not-saved-tag")).toHaveCount(0);
});

test("a line of colons in HTML inside a named block isn't saved, with the same words", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "source-refused-named", ':::{note-box}\n<hr class="tram">\n:::\n');
  await endOf(page, '<hr class="tram">');
  await page.keyboard.press("Enter");
  await page.keyboard.type(":::", { delay: 40 });
  await expect(page.locator(".nido-not-saved-tag")).toHaveText("Not saved");
  await expect(page.getByText("Saving would have changed other parts of the file.")).toBeVisible();
  await expect(page.getByText(/edited this block at the same time/u)).toHaveCount(0);
});

const CODE_PAGE = `# Notes

\`\`\`ts
const total = 4;
\`\`\`

:::{math}
x = 1
:::
`;

test("a label's picker switches a Math block to Python and a code block to Math, the text kept", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "source-picker", CODE_PAGE);
  const labels = content(page).locator(".nido-source-kind");
  await expect(labels).toHaveText(["TypeScript", "Math"]);

  await labels.nth(1).click();
  const search = page.getByRole("combobox", { name: "Search" });
  await expect(search).toBeFocused();
  await expect(page.getByRole("option", { name: "Math", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  // Under its label.
  const under = (at: number) => async () => {
    const label = await labels.nth(at).boundingBox();
    const field = await search.boundingBox();
    if (label === null || field === null) return false;
    return field.y > label.y + label.height && Math.abs(field.x - label.x) < 24;
  };
  await expect.poll(under(1)).toBe(true);
  await search.fill("py");
  await page.keyboard.press("Enter");
  await expect(search).toHaveCount(0);
  await expect(labels).toHaveText(["TypeScript", "Python"]);
  await expect.poll(() => saved(page, file)).toMatch(/```python\nx = 1\n```\n/u);

  await labels.nth(0).click();
  await expect.poll(under(0)).toBe(true);
  await page.getByRole("option", { name: "Math", exact: true }).click();
  await expect(labels).toHaveText(["Math", "Python"]);
  await expect.poll(() => saved(page, file)).toMatch(/:::\{math\}\nconst total = 4;\n:::\n/u);

  await page.reload();
  await expect(labels).toHaveText(["Math", "Python"]);
});

test("Escape closes the picker and changes nothing; HTML's label has none", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "source-picker-escape", PAGE);
  const before = await saved(page, file);
  const labels = content(page).locator(".nido-source-kind");
  await labels.nth(0).click();
  await expect(page.getByRole("combobox", { name: "Search" })).toHaveCount(0);
  await labels.nth(1).click();
  await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Search" })).toHaveCount(0);
  await expect(labels).toHaveText(["HTML", "Math"]);
  expect(await saved(page, file)).toBe(before);
});

test("Tab reaches a label that opens a picker, Enter or Space opens it, and Escape gives the focus back", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "source-picker-keys", PAGE);
  const labels = content(page).locator(".nido-source-kind");
  const search = page.getByRole("combobox", { name: "Search" });
  await endOf(page, "Notes");
  // HTML's label opens nothing, so Tab passes it.
  await page.keyboard.press("Tab");
  await expect(labels.nth(1)).toBeFocused();
  // The app's focus ring.
  expect(await labels.nth(1).evaluate((label) => getComputedStyle(label).boxShadow)).toContain(
    "0px 0px 0px 3px",
  );
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(page.getByRole("option", { name: "Math", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(labels.nth(1)).toBeFocused();
  await expect(content(page)).toContainText("x = 1");

  await page.keyboard.press(" ");
  await expect(search).toBeFocused();
  await search.fill("py");
  await page.keyboard.press("Enter");
  await expect(labels).toHaveText(["HTML", "Python"]);
  await expect.poll(() => saved(page, file)).toMatch(/```python\nx = 1\n```\n/u);
});
