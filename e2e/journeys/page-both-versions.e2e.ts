import { readFile, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { editorSelection, endOf, openPage, saved } from "../support/page-typing.js";
import { openSidebar } from "../support/workspace.js";
import { expect, layout, test } from "../support/fixtures.js";

/** The toasts asking about a kept pair, the front one first. */
const pairToasts = (page: Page) =>
  page.locator("[data-slot=toast]", { hasText: "Both versions kept" });

/**
 * Rewrites the block reading `words` as `mine`, and before the save goes, a second after the last
 * key, rewrites the same words in the file as `theirs`, as another editor would.
 */
async function bothChange(
  page: Page,
  file: string,
  opened: string,
  changes: { words: string; mine: string; theirs: string }[],
) {
  // The save waits until the file is written, so it meets the other edit however slow the machine.
  let release = () => {};
  const written = new Promise<void>((resolve) => {
    release = resolve;
  });
  const saves = "**/items/document/edits";
  await page.route(saves, async (route) => {
    await written;
    await route.fallback();
  });
  let text = opened;
  for (const { words, mine, theirs } of changes) {
    await endOf(page, words);
    await page.keyboard.press("Shift+Home");
    await page.keyboard.type(mine);
    text = text.replace(words, theirs);
  }
  await writeFile(file, text);
  release();
  await page.unroute(saves);
}

test("the same words changed here and on disk: both versions show, marked, with a toast", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "both-one",
    "We land at 15:40.\n\nDinner is at eight.\n\nSaturday is for the old town.\n",
  );
  await bothChange(page, file, opened, [
    {
      words: "Dinner is at eight.",
      mine: "Dinner is at seven, a short walk.",
      theirs: "Dinner is at nine.",
    },
  ]);
  const content = page.locator(".nido-page-content");
  const theirs = content.locator(".nido-kept-theirs", { hasText: "Dinner is at nine." });
  const mine = content.locator(".nido-kept-mine", { hasText: "Dinner is at seven, a short walk." });
  await expect(theirs).toBeVisible({ timeout: 15_000 });
  await expect(mine).toBeVisible();
  await expect(page.locator(".nido-kept-tag-theirs")).toHaveText("Other edit");
  await expect(page.locator(".nido-kept-tag-mine")).toHaveText("My edit");
  await expect(pairToasts(page)).toHaveCount(1);
  await expect(pairToasts(page)).toContainText(
    "Another device, an agent or someone else edited this block at the same time.",
  );
  // One pair: nothing to tell apart, so no border.
  await expect(content.locator(".nido-kept-asked")).toHaveCount(0);

  await pairToasts(page).getByRole("button", { name: "Keep my edit" }).click();
  await expect(pairToasts(page)).toHaveCount(0);
  await expect(content.locator(".nido-kept")).toHaveCount(0);
  await expect(content.getByText("Dinner is at nine.")).toHaveCount(0);
  await expect
    .poll(() => saved(page, file))
    .toContain("We land at 15:40.\n\nDinner is at seven, a short walk.\n\nSaturday");
  expect(await readFile(file, "utf8")).not.toContain("nine");
});

test("'Keep other edit' keeps theirs and removes mine", async ({ page, nido }) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "both-other",
    "Dinner is at eight.\n\nEnd.\n",
  );
  await bothChange(page, file, opened, [
    { words: "Dinner is at eight.", mine: "Dinner is at seven.", theirs: "Dinner is at nine." },
  ]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await pairToasts(page).getByRole("button", { name: "Keep other edit" }).click();
  await expect(page.locator(".nido-kept")).toHaveCount(0);
  await expect.poll(() => saved(page, file)).toContain("Dinner is at nine.\n\nEnd.\n");
  expect(await readFile(file, "utf8")).not.toContain("seven");
});

test("closing the toast, or editing one of the two, ends the marks and keeps both", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "both-close",
    "Dinner is at eight.\n\nLunch is at one.\n\nEnd.\n",
  );
  await bothChange(page, file, opened, [
    { words: "Dinner is at eight.", mine: "Dinner is at seven.", theirs: "Dinner is at nine." },
  ]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await pairToasts(page).locator("[data-slot=toast-close]").click();
  await expect(pairToasts(page)).toHaveCount(0);
  await expect(page.locator(".nido-kept")).toHaveCount(0);
  const text = await saved(page, file);
  expect(text).toContain("Dinner is at nine.");
  expect(text).toContain("Dinner is at seven.");

  await bothChange(page, file, await readFile(file, "utf8"), [
    { words: "Lunch is at one.", mine: "Lunch is at noon.", theirs: "Lunch is at two." },
  ]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await endOf(page, "Lunch is at two.");
  await page.keyboard.type("!");
  await expect(pairToasts(page)).toHaveCount(0);
  await expect(page.locator(".nido-kept")).toHaveCount(0);
});

/** How far the Page is scrolled: its scrolling element's position. */
const scrolled = (page: Page) =>
  page.locator(".nido-page-content").evaluate((content) => {
    let element: Element | null = content;
    while (element && element.scrollHeight <= element.clientHeight) element = element.parentElement;
    return element?.scrollTop ?? 0;
  });

/** The toast in front: Base UI numbers the stack from it. */
const front = (page: Page) => page.locator('[data-slot=toast][style*="--toast-index: 0"]');

const twoPairs = "One is at eight.\n\nBetween.\n\nTwo is at nine.\n\nEnd.\n";
const bothPairs = [
  { words: "One is at eight.", mine: "One is at seven.", theirs: "One is at six." },
  { words: "Two is at nine.", mine: "Two is at ten.", theirs: "Two is at noon." },
];

test("two pairs: one toast each, the pair with the cursor in front and bordered", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "both-two", twoPairs);
  // The cursor ends in the second pair's block.
  await bothChange(page, file, opened, bothPairs);
  await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
  const content = page.locator(".nido-page-content");
  const asked = content.locator(".nido-kept-asked");
  await expect(asked).toHaveCount(2);
  await expect(asked.first()).toHaveText("Two is at noon.");
  await expect(asked.last()).toHaveText("Two is at ten.");

  // Each toast acts on its own pair; the one left has no border. It's in view already, so the
  // Page doesn't move.
  const before = await scrolled(page);
  await front(page).getByRole("button", { name: "Keep my edit" }).click();
  await expect(pairToasts(page)).toHaveCount(1);
  await expect(content.getByText("Two is at noon.")).toHaveCount(0);
  await expect(content.locator(".nido-kept")).toHaveCount(2);
  await expect(asked).toHaveCount(0);
  expect(await scrolled(page)).toBe(before);
  // Once the answer's save has come back, the tags left are still on their blocks.
  await page.waitForTimeout(2500);
  expect(await tagsOnBlocks(page)).toBe(true);
  await front(page).getByRole("button", { name: "Keep other edit" }).click();
  await expect(content.locator(".nido-kept")).toHaveCount(0);
  const text = await saved(page, file);
  expect(text).toContain("One is at six.\n\nBetween.\n\nTwo is at ten.\n\nEnd.\n");
});

// An editor update can undo Shift+Home. Check the editor’s selection before replacing the text.
async function selectBlock(page: Page, words: string) {
  await expect(async () => {
    await endOf(page, words);
    await page.keyboard.press("Shift+Home");
    expect(await editorSelection(page)).toEqual({
      from: { text: words, offset: 0 },
      to: { text: words, offset: words.length },
    });
  }).toPass({ timeout: 10_000 });
}

// Type the second edit while the first save waits. Keeping both versions of the first
// paragraph shifts the remaining paragraphs down one position.
test("keeps both edits in the right paragraphs when the first save merges outside changes", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "both-while-saving", twoPairs);
  let release = () => {};
  const written = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = () => {};
  const onItsWay = new Promise<void>((resolve) => {
    started = resolve;
  });
  const saves = "**/items/document/edits";
  await page.route(saves, async (route) => {
    started();
    await written;
    await route.fallback();
  });
  const [one, two] = [bothPairs[0]!, bothPairs[1]!];
  await selectBlock(page, one.words);
  await page.keyboard.insertText(one.mine);
  await onItsWay;
  await selectBlock(page, two.words);
  await page.keyboard.insertText(two.mine);
  await writeFile(file, opened.replace(one.words, one.theirs).replace(two.words, two.theirs));
  release();
  await page.unroute(saves);

  await expect
    .poll(() => saved(page, file))
    .toContain(
      [one.theirs, one.mine, "Between.", two.theirs, two.mine, "End."].join("\n\n") + "\n",
    );
  // Each insertion gets its own save. Both versions of the first paragraph (six and seven)
  // remain in the file, but only the second conflict gets a notification.
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
});

// Closing the tab leaves no time for a second request to supply the starting text.
test("saves the second edit when the tab closes before the merged Page loads", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "leave-while-merging",
    "One.\n\nTwo.\n\nThree.\n",
  );
  let release = () => {};
  const written = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = () => {};
  const onItsWay = new Promise<void>((resolve) => {
    started = resolve;
  });
  const saves = "**/items/document/edits";
  await page.route(saves, async (route) => {
    started();
    await written;
    await route.fallback();
  });
  await endOf(page, "One.");
  await page.keyboard.insertText(" first");
  await onItsWay;
  await endOf(page, "Two.");
  await page.keyboard.insertText(" second");
  await writeFile(file, opened + "\nFrom outside.\n");
  // Hold the read so the tab closes before the editor receives the merged file.
  await page.route(
    (url) => url.pathname.endsWith("/items/document"),
    () => {},
  );
  const firstSaved = page.waitForResponse(
    (response) => response.url().includes("/items/document/edits") && response.status() === 200,
  );
  release();
  await page.unroute(saves);
  await firstSaved;
  await page.close();

  await expect
    .poll(() => readFile(file, "utf8"))
    .toContain("One. first\n\nTwo. second\n\nThree.\n\nFrom outside.\n");
});

test("pointing at the toast behind moves the border to its pair, and back", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "both-point", twoPairs);
  await bothChange(page, file, opened, bothPairs);
  await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
  const asked = page.locator(".nido-page-content .nido-kept-asked");
  await expect(asked.first()).toHaveText("Two is at noon.");
  // The stack spreads out under the pointer; then the pointer goes to the toast behind.
  await front(page).hover();
  await page.locator('[data-slot=toast][style*="--toast-index: 1"]').hover();
  await expect(asked.first()).toHaveText("One is at six.");
  await page.mouse.move(5, 5);
  await expect(asked.first()).toHaveText("Two is at noon.");
});

test("the next pair's toast coming forward scrolls the Page to it; the cursor stays", async ({
  page,
  nido,
}) => {
  const filler = Array.from({ length: 40 }, (_, line) => `Line ${line + 1} of the trip.`);
  const text = ["One is at eight.", ...filler, "Two is at nine.", "End."].join("\n\n") + "\n";
  const { file, opened } = await openPage(page, nido, "both-scroll", text);
  // The second change first, so the cursor ends in the first pair's block, at the top.
  await bothChange(page, file, opened, [bothPairs[1]!, bothPairs[0]!]);
  await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
  const second = page.locator(".nido-page-content .nido-kept-mine", { hasText: "Two is at ten." });
  await expect(second).not.toBeInViewport();
  await front(page).getByRole("button", { name: "Keep my edit" }).click();
  await expect(second).toBeInViewport();
  const cursor = { text: "One is at seven.", offset: 16 };
  await expect
    .poll(() =>
      page.evaluate(`(() => {
      const { $from } = document.querySelector(".nido-page-content .ProseMirror").editor.state.selection;
      return { text: $from.parent.textContent, offset: $from.parentOffset };
    })()`),
    )
    .toEqual(cursor);
});

test("a save that fails while the toasts show puts its toast in front", async ({ page, nido }) => {
  const { file, opened } = await openPage(page, nido, "both-failed", twoPairs);
  await bothChange(page, file, opened, bothPairs);
  await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
  await page.route("**/items/document/edits", (route) => route.fulfill({ status: 500 }));
  await endOf(page, "Between.");
  await page.keyboard.type(" More.");
  await expect(front(page)).toContainText("Unable to save", { timeout: 15_000 });
  await expect(pairToasts(page)).toHaveCount(2);
});

test("a pair that arrives while another shows comes in front and takes the border", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "both-later", twoPairs);
  await bothChange(page, file, opened, [bothPairs[0]!]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => saved(page, file)).toContain("One is at seven.");
  await bothChange(page, file, await readFile(file, "utf8"), [bothPairs[1]!]);
  await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
  const asked = page.locator(".nido-page-content .nido-kept-asked");
  await expect(asked.first()).toHaveText("Two is at noon.");
  await front(page).getByRole("button", { name: "Keep my edit" }).click();
  await expect(page.getByText("Two is at noon.")).toHaveCount(0);
  await expect(page.getByText("One is at six.")).toBeVisible();
});

test("keeping my edit of a list item keeps the items under the other one", async ({
  page,
  nido,
}) => {
  const text = "- Parent is at eight.\n  - Child one.\n  - Child two.\n- Last.\n";
  const { file, opened } = await openPage(page, nido, "both-items", text);
  await bothChange(page, file, opened, [
    { words: "Parent is at eight.", mine: "Parent is at seven.", theirs: "Parent is at six." },
  ]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await pairToasts(page).getByRole("button", { name: "Keep my edit" }).click();
  await expect(page.locator(".nido-kept")).toHaveCount(0);
  const saved_ = await saved(page, file);
  expect(saved_).toContain("- Parent is at seven.\n  - Child one.\n  - Child two.\n- Last.\n");
  expect(saved_).not.toContain("six");
});

/**
 * Whether each kept block's tag sits on its block: just above its top, at its band's right end,
 * as `NotSavedTags` places it.
 */
const tagsOnBlocks = (page: Page) =>
  page.evaluate(() =>
    (["theirs", "mine"] as const).every((side) => {
      const blocks = [...document.querySelectorAll(`.nido-page-content .nido-kept-${side}`)];
      const tags = [...document.querySelectorAll(`.nido-kept-tag-${side}`)];
      return (
        blocks.length === tags.length &&
        blocks.every((block, index) => {
          const box = block.getBoundingClientRect();
          const tag = tags[index]!.getBoundingClientRect();
          const above = block.tagName === "LI" ? 17 : 14;
          return (
            Math.abs(tag.top - (box.top - above)) <= 3 && Math.abs(tag.right - (box.right + 4)) <= 3
          );
        })
      );
    }),
  );

/** Sets where toasts show, from Settings. */
async function toastsAt(page: Page, position: string) {
  await openSidebar(page);
  await page.getByRole("button", { name: "Settings" }).first().click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Appearance" }).click();
  await settings.getByRole("combobox", { name: "Notification position" }).click();
  await page.getByRole("option", { name: position }).click();
  await expect(settings.getByRole("combobox", { name: "Notification position" })).toHaveText(
    position,
  );
  // Escape closes the list first, then Settings.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0, { timeout: 1000 });
  }).toPass();
}

/**
 * Whether the front pair's blocks, with the tags above them, are in the window and clear of the
 * toasts: the pair with the border, or the only pair.
 */
const pairClear = (page: Page) =>
  page.evaluate(() => {
    const asked = [...document.querySelectorAll(".nido-page-content .nido-kept-asked")];
    const blocks =
      asked.length > 0 ? asked : [...document.querySelectorAll(".nido-page-content .nido-kept")];
    const toasts = [...document.querySelectorAll("[data-slot=toast]:not([data-ending-style])")]
      .map((toast) => toast.getBoundingClientRect())
      .filter((box) => box.height > 0);
    return (
      blocks.length > 0 &&
      blocks.every((block) => {
        const box = block.getBoundingClientRect();
        const top = box.top - 18;
        const inWindow = top >= 0 && box.bottom <= window.innerHeight;
        return inWindow && toasts.every((toast) => box.bottom <= toast.top || top >= toast.bottom);
      })
    );
  });

const longPage = (lines: number, after: number) => {
  const filler = (count: number, from: number) =>
    Array.from({ length: count }, (_, line) => `Line ${line + from} of the trip.`);
  return (
    [
      ...filler(lines, 1),
      "One is at eight.",
      ...filler(after, 100),
      "Two is at nine.",
      "End.",
    ].join("\n\n") + "\n"
  );
};

for (const { position, name } of [
  { position: "Bottom right", name: "bottom" },
  { position: "Top right", name: "top" },
]) {
  for (const { where, after } of [
    { where: "mid-Page", after: 30 },
    { where: "at the Page's end", after: 12 },
  ]) {
    test(`with toasts at the ${name}, the next pair lands clear of them, ${where}`, async ({
      page,
      nido,
    }) => {
      const folder = `both-${name}-${after}`;
      const { file, opened } = await openPage(page, nido, folder, longPage(3, after));
      if (name === "top") await toastsAt(page, position);
      // The second change first, so the cursor ends in the first pair, and that pair is in front.
      await bothChange(page, file, opened, [bothPairs[1]!, bothPairs[0]!]);
      await expect(pairToasts(page)).toHaveCount(2, { timeout: 15_000 });
      await front(page).getByRole("button", { name: "Keep my edit" }).click();
      await expect(page.locator(".nido-kept")).toHaveCount(2);
      await expect.poll(() => pairClear(page)).toBe(true);
    });
  }
}

test("with toasts at the top, a pair first on the Page lands clear below them", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "both-first-top", twoPairs);
  await toastsAt(page, "Top center");
  await bothChange(page, file, opened, [bothPairs[0]!]);
  await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
  await expect.poll(() => pairClear(page)).toBe(true);
});

test(
  "a pair already in view where its toast comes in moves clear of it",
  layout,
  async ({ page, nido }) => {
    const filler = Array.from({ length: 30 }, (_, line) => `Line ${line + 1} of the trip.`);
    const text = [...filler, "One is at eight.", "End."].join("\n\n") + "\n";
    const { file, opened } = await openPage(page, nido, "both-in-view", text);
    // The cursor in the pair's block, near the window's bottom, where the toast comes in.
    await bothChange(page, file, opened, [bothPairs[0]!]);
    await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => pairClear(page)).toBe(true);
  },
);

test(
  "with three pairs far apart, each next pair lands clear of the stack",
  layout,
  async ({ page, nido }) => {
    const filler = (from: number) =>
      Array.from({ length: 30 }, (_, line) => `Line ${line + from} of the trip.`);
    const text =
      [
        ...filler(1),
        "One is at eight.",
        ...filler(100),
        "Two is at nine.",
        ...filler(200),
        "Three is at ten.",
        ...filler(300),
      ].join("\n\n") + "\n";
    const { file, opened } = await openPage(page, nido, "both-three", text);
    // The first pair's change last, so the cursor ends there and its pair is in front.
    await bothChange(page, file, opened, [
      { words: "Three is at ten.", mine: "Three is at eleven.", theirs: "Three is at noon." },
      bothPairs[1]!,
      bothPairs[0]!,
    ]);
    await expect(pairToasts(page)).toHaveCount(3, { timeout: 15_000 });
    await expect.poll(() => pairClear(page)).toBe(true);
    for (const left of [2, 1]) {
      await front(page).getByRole("button", { name: "Keep my edit" }).click();
      await expect(pairToasts(page)).toHaveCount(left);
      // The pointer rests on the stack, as after a click, so it may stay spread out.
      await expect.poll(() => pairClear(page), { timeout: 10_000 }).toBe(true);
      // Once the save of the answer has come back too, every tag is still on its block.
      await page.waitForTimeout(2500);
      expect(await tagsOnBlocks(page)).toBe(true);
    }
  },
);

for (const lines of [9, 10]) {
  test(
    `on a Page too short to scroll, ${lines} lines then a pair, the pair moves clear of its toast`,
    layout,
    async ({ page, nido }) => {
      const filler = Array.from({ length: lines }, (_, line) => `Line ${line + 1} of the trip.`);
      const text = [...filler, "One is at eight."].join("\n\n") + "\n";
      const { file, opened } = await openPage(page, nido, `both-short-${lines}`, text);
      await bothChange(page, file, opened, [bothPairs[0]!]);
      await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
      await expect.poll(() => pairClear(page)).toBe(true);
      // Both tags show, on their own blocks, with the room added at the Page's end.
      await expect(page.locator(".nido-kept-tag-theirs")).toBeInViewport();
      await expect(page.locator(".nido-kept-tag-mine")).toBeInViewport();
      await expect.poll(() => tagsOnBlocks(page)).toBe(true);
      await page.waitForTimeout(2500);
      expect(await tagsOnBlocks(page)).toBe(true);
    },
  );
}

for (const [name, lines, height] of [
  ["a Page too short to scroll, nine lines then the pair", 9, null],
  ["a Page that fills its area to the pixel", 10, 800],
] as const) {
  test(`with reduced motion, on ${name}, the pair jumps clear of its toast`, async ({
    page,
    nido,
  }) => {
    // Reduced motion gives every element a short transition, so the room is laid out a moment
    // after it's set, and the instant scroll comes before it.
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (height !== null) await page.setViewportSize({ width: 1280, height });
    const filler = Array.from({ length: lines }, (_, line) => `Line ${line + 1} of the trip.`);
    const after = height === null ? [] : ["End."];
    const text = [...filler, "One is at eight.", ...after].join("\n\n") + "\n";
    const { file, opened } = await openPage(page, nido, `both-still-${lines}`, text);
    await bothChange(page, file, opened, [bothPairs[0]!]);
    await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => pairClear(page)).toBe(true);
    await expect.poll(() => tagsOnBlocks(page)).toBe(true);
  });
}

for (const height of [800, 801]) {
  test(`on a Page that fills its area to the pixel once the pair is in (${height} px), the pair moves clear with just the room it needs`, async ({
    page,
    nido,
  }) => {
    // Ten lines, the pair and one more line fill the Page's area to within a pixel at these
    // window heights, with the other version in: the area doesn't scroll yet, and nothing is
    // short of its height.
    await page.setViewportSize({ width: 1280, height });
    const filler = Array.from({ length: 10 }, (_, line) => `Line ${line + 1} of the trip.`);
    const text = [...filler, "One is at eight.", "End."].join("\n\n") + "\n";
    const { file, opened } = await openPage(page, nido, `both-exact-${height}`, text);
    await bothChange(page, file, opened, [bothPairs[0]!]);
    await expect(pairToasts(page)).toHaveCount(1, { timeout: 15_000 });
    await expect.poll(() => pairClear(page)).toBe(true);
    await expect.poll(() => tagsOnBlocks(page)).toBe(true);
    // Only the room it needed, well under a window's height.
    await page.waitForTimeout(1500);
    const room = await page
      .locator(".nido-page-content .ProseMirror")
      .evaluate((editor) => Number.parseFloat(getComputedStyle(editor).paddingBottom) || 0);
    expect(room).toBeLessThan(200);
  });
}
