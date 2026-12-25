import { writeFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { editorSelection, endOf, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/** The strength of the highlight behind `block` now: its tint's opacity, 0 without one. */
const strength = (block: Locator) =>
  block.evaluate((element) =>
    element.classList.contains("nido-outside-change")
      ? Number(getComputedStyle(element, "::after").opacity)
      : 0,
  );

/**
 * The tint's fade behind `block` now: how far into it, in ms, and its opacity then, read in one go
 * from the animation itself, so a slow machine doesn't change what's expected.
 */
const fade = (block: Locator) =>
  block.evaluate((element) => {
    const animation = element
      .getAnimations({ subtree: true })
      .find(
        (running) =>
          running instanceof CSSAnimation && running.animationName === "nido-outside-change",
      );
    const time = animation?.currentTime;
    return {
      time: typeof time === "number" ? time : null,
      opacity: Number(getComputedStyle(element, "::after").opacity),
    };
  });

/** Changes the file on disk, as another editor would, and waits for the Page to show it. */
async function changeOnDisk(page: Page, file: string, text: string, from: string, to: string) {
  await writeFile(file, text.replace(from, to));
  await expect(page.locator(".nido-page-content").getByText(to, { exact: true })).toBeVisible();
}

test("a block changed on disk updates in place and glows; the cursor stays in its block", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "outside-in-place",
    "First.\n\nSecond.\n\nThird.\n",
  );
  await endOf(page, "Second.");
  await changeOnDisk(page, file, opened, "First.", "First, changed elsewhere.");
  const changed = page.locator(".nido-page-content p", { hasText: "First, changed elsewhere." });
  const end = { text: "Second.", offset: 7 };
  expect(await editorSelection(page)).toEqual({ from: end, to: end });
  // Full strength for 2 seconds, then a 2-second fade, then gone.
  const { time, opacity } = await fade(changed);
  expect(time).not.toBeNull();
  const into = time ?? 0;
  if (into < 2000) expect(opacity).toBe(1);
  else expect(opacity).toBeCloseTo(1 - (into - 2000) / 2000, 1);
  expect(
    await changed.evaluate((element) => {
      const { animationName, animationDuration } = getComputedStyle(element, "::after");
      return [animationName, animationDuration];
    }),
  ).toEqual(["nido-outside-change", "4s"]);
  await expect.poll(() => strength(changed), { timeout: 4000 }).toBeLessThan(1);
  await expect(changed).not.toHaveClass(/nido-outside-change/, { timeout: 3000 });
  await expect(page.locator(".nido-outside-change")).toHaveCount(0);

  await page.keyboard.type(" Mine.");
  const text = await saved(page, file);
  expect(text).toContain("First, changed elsewhere.\n\nSecond. Mine.\n\nThird.\n");
});

test("with reduced motion the highlight holds without fading, and goes after 4 seconds", async ({
  page,
  nido,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { file, opened } = await openPage(page, nido, "outside-still", "First.\n\nSecond.\n");
  await endOf(page, "Second.");
  await changeOnDisk(page, file, opened, "First.", "First, changed elsewhere.");
  const changed = page.locator(".nido-page-content p", { hasText: "First, changed elsewhere." });
  await expect(changed).toHaveClass(/nido-outside-change/);
  await page.waitForTimeout(3000);
  expect(await strength(changed)).toBe(1);
  await expect(changed).not.toHaveClass(/nido-outside-change/, { timeout: 2500 });
});

test("my edit to a block deleted on disk stays and glows", async ({ page, nido }) => {
  const { file, opened } = await openPage(page, nido, "kept", "First.\n\nSecond.\n\nThird.\n");
  await endOf(page, "Second.");
  await page.keyboard.type(" Mine.");
  // Before the save goes, a second after the last key.
  await writeFile(file, opened.replace("Second.\n\n", ""));
  const kept = page.locator(".nido-page-content p", { hasText: "Second. Mine." });
  await expect(kept).toHaveClass(/nido-outside-change/, { timeout: 10_000 });
  expect(await saved(page, file)).toContain("First.\n\nSecond. Mine.\n\nThird.\n");
  await expect(kept).not.toHaveClass(/nido-outside-change/, { timeout: 5000 });
});

test("a block I deleted that was changed on disk comes back and glows", async ({ page, nido }) => {
  const { file, opened } = await openPage(page, nido, "back", "First.\n\nSecond.\n\nThird.\n");
  await endOf(page, "Second.");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  // Before the save goes, a second after the last key.
  await writeFile(file, opened.replace("Second.", "Second, changed elsewhere."));
  const back = page.locator(".nido-page-content p", { hasText: "Second, changed elsewhere." });
  await expect(back).toHaveClass(/nido-outside-change/, { timeout: 10_000 });
  expect(await saved(page, file)).toContain("First.\n\nSecond, changed elsewhere.\n\nThird.\n");
});

test("every kind of block glows when it changes on disk", async ({ page, nido }) => {
  const text = [
    "Start.",
    "",
    "## Plan",
    "",
    "> Take the long way.",
    "",
    "First part.",
    "",
    "Second part.",
    "",
    "```sh",
    "rsync -a photos/ backup/",
    "```",
    "",
    "> [!NOTE]",
    "> Opens at noon.",
    "",
    "| Day | Miles |",
    "| --- | --- |",
    "| Sat | 8 |",
    "",
    "- [ ] buy food",
    "",
  ].join("\n");
  const { file, opened } = await openPage(page, nido, "kinds", text);
  await endOf(page, "Start.");
  const changes: [string, string][] = [
    ["## Plan", "## Plan B"],
    ["> Take the long way.", "> Take the long way round."],
    ["First part.\n\nSecond part.", "First part.\n\n---\n\nSecond part."],
    ["rsync -a photos/", "rsync -av photos/"],
    ["> Opens at noon.", "> Opens at ten."],
    ["| Sat | 8 |", "| Sat | 9 |"],
    ["- [ ] buy food", "- [x] buy food"],
  ];
  let changed = opened;
  for (const [from, to] of changes) changed = changed.replace(from, to);
  await writeFile(file, changed);
  const content = page.locator(".nido-page-content");
  for (const glowing of [
    content.locator("h2", { hasText: "Plan B" }),
    content.locator("blockquote p", { hasText: "Take the long way round." }),
    content.locator("hr"),
    content.locator("[data-nido-code]", { hasText: "rsync -av" }),
    content.locator(".nido-callout", { hasText: "Opens at ten." }),
    content.locator(".nido-outside-change", { hasText: "Sat" }),
    content.locator("li", { hasText: "buy food" }),
  ]) {
    await expect(glowing).toHaveClass(/nido-outside-change/);
  }
  await expect(content.locator(".nido-outside-change")).toHaveCount(7);
});

test("the cursor stays in its block when the block before it changes too", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "both", "First.\n\nSecond.\n\nThird.\n");
  await endOf(page, "Second.");
  for (let back = 0; back < 4; back++) await page.keyboard.press("ArrowLeft");
  const at = { text: "Second.", offset: 3 };
  await expect.poll(() => editorSelection(page)).toEqual({ from: at, to: at });
  await writeFile(
    file,
    opened.replace("First.", "First, changed.").replace("Second.", "Second, changed."),
  );
  await expect(page.getByText("Second, changed.", { exact: true })).toBeVisible();
  const moved = { text: "Second, changed.", offset: 3 };
  expect(await editorSelection(page)).toEqual({ from: moved, to: moved });
  await page.keyboard.type("Z");
  expect(await saved(page, file)).toContain("First, changed.\n\nSecZond, changed.\n\nThird.\n");
});

test("a highlighted callout and table row still take clicks", async ({ page, nido }) => {
  // The highlight holds at full strength with reduced motion, so the clicks land under it.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const text =
    "Start.\n\n> [!NOTE]\n> Opens at noon.\n\n| Day | Miles |\n| --- | --- |\n| Sat | 8 |\n";
  const { file, opened } = await openPage(page, nido, "clicks", text);
  await endOf(page, "Start.");
  await writeFile(
    file,
    opened.replace("> Opens at noon.", "> Opens at ten.").replace("| Sat | 8 |", "| Sat | 9 |"),
  );
  const content = page.locator(".nido-page-content");
  const callout = content.locator(".nido-callout", { hasText: "Opens at ten." });
  const table = content.locator("table", { hasText: "Sat" });
  const row = table.locator("tr", { hasText: "Sat" });
  await expect(callout).toHaveClass(/nido-outside-change/);
  await expect(row).toHaveClass(/nido-outside-change/);
  await expect(table).not.toHaveClass(/nido-outside-change/);

  // Under each tint is the block's own content, which a click reaches.
  const under = async (target: Locator) => {
    const box = await target.boundingBox();
    if (box === null) return null;
    const at = { x: box.x + 4, y: box.y + box.height / 2 };
    return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null, at);
  };
  expect(await under(table.getByText("Sat", { exact: true }))).toBe("Sat");
  await table.getByText("Sat", { exact: true }).click();
  await expect(table).toHaveClass(/nido-cursor-block/);
  await expect(row).toHaveClass(/nido-outside-change/);

  expect(await under(content.getByText("Opens at ten.", { exact: true }))).toBe("Opens at ten.");
  await endOf(page, "Opens at ten.");
  await page.keyboard.type(" Mine.");
  expect(await saved(page, file)).toContain("> Opens at ten. Mine.\n");
});

test("every list kind's tint starts where a paragraph's does", async ({ page, nido }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const text = "Start.\n\nWords.\n\n- bullet\n\n1. number\n\n- [ ] to-do\n";
  const { file, opened } = await openPage(page, nido, "edges", text);
  await endOf(page, "Start.");
  await writeFile(
    file,
    opened
      .replace("Words.", "Words, changed.")
      .replace("- bullet", "- bullet, changed")
      .replace("1. number", "1. number, changed")
      .replace("- [ ] to-do", "- [ ] to-do, changed"),
  );
  const glowing = page.locator(".nido-page-content .nido-outside-change");
  await expect(glowing).toHaveCount(4);
  // Where each tint's left edge is on the page.
  const edges = await glowing.evaluateAll((elements) =>
    elements.map(
      (element) =>
        element.getBoundingClientRect().left +
        Number.parseFloat(getComputedStyle(element, "::after").left),
    ),
  );
  const [paragraph, ...lists] = edges;
  for (const edge of lists) expect(Math.abs(edge - (paragraph ?? 0))).toBeLessThan(1);
});
