import { copyFile, readFile, writeFile } from "node:fs/promises";
import {
  cursorBlock,
  editorSelection,
  endOf,
  mod,
  openPage,
  saved,
  startOf,
} from "../support/page-typing.js";
import { refreshNestCatalog } from "@nido/core";
import { openInExplorer } from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Typing in a Page, through the real API and Core, on files in the worker's sample Home. Each
 * journey uses a folder of its own, since journeys in a worker share the Home.
 */

const table = "| a | b |\n| - | - |\n| 1 | 2 |";

test("typing in a Page saves itself, and a reload shows it", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "typing", "# Notes\n\nFirst words.\n");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await endOf(page, "First words.");
  await page.keyboard.type(" More words.");
  await expect(page.getByText("Saving", { exact: true })).toBeVisible();
  await expect.poll(() => saved(page, file)).toContain("First words. More words.\n");

  // Nido's own save comes back as a change on disk: the editor keeps the cursor where it was.
  await page.keyboard.type(" Last.");
  await expect.poll(() => saved(page, file)).toContain("First words. More words. Last.\n");

  await page.reload();
  await expect(page.getByText("First words. More words. Last.")).toBeVisible();
});

test("a new paragraph typed after a pause stays where it is, and so does what's typed in it", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "pause-enter", "# Notes\n\nPara.\n");
  await endOf(page, "Para.");
  // Words, a pause long enough for a save, Enter, words: the save's read lands on the empty
  // paragraph Enter made, which no save sends.
  // Enter goes as a key of the typing, with the same gap before the next letter as a person leaves.
  const rounds: [string, number][] = [
    [" one", 900],
    ["two", 1000],
    ["three", 950],
  ];
  for (const [words, pause] of rounds) {
    await page.keyboard.type(words, { delay: 90 });
    await page.waitForTimeout(pause);
    await page.keyboard.type("\n", { delay: 90 });
  }
  await page.keyboard.type("four", { delay: 90 });
  await expect.poll(() => saved(page, file)).toContain("Para. one\n\ntwo\n\nthree\n\nfour\n");
  const blocks = page.locator(".nido-page-content .ProseMirror > *");
  await expect(blocks).toHaveText(["Notes", "Para. one", "two", "three", "four"]);
});

test("a change on disk while a new paragraph is still empty keeps it, with the cursor in it", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "empty-kept", "First.\n\nPara.\n");
  await endOf(page, "Para.");
  // An empty paragraph isn't sent: nothing waits to save, so the change on disk replaces what's
  // shown at once.
  await page.keyboard.type("\n", { delay: 40 });
  const now = await readFile(file, "utf8");
  await writeFile(file, now.replace("First.", "First, changed outside."));
  await expect(page.getByText("First, changed outside.")).toBeVisible();
  await page.keyboard.type("Typed after.", { delay: 40 });
  await expect.poll(() => saved(page, file)).toContain("Para.\n\nTyped after.\n");
  const blocks = page.locator(".nido-page-content .ProseMirror > *");
  await expect(blocks).toHaveText(["First, changed outside.", "Para.", "Typed after."]);
});

test("a block added on disk above a still-empty paragraph keeps the paragraph where it was", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "empty-below-added", "First.\n\nSecond.\n");
  await endOf(page, "Second.");
  await page.keyboard.type("\n", { delay: 40 });
  await page.waitForTimeout(1500);
  const now = await readFile(file, "utf8");
  await writeFile(file, now.replace("First.", "Zero.\n\nFirst."));
  await expect(page.getByText("Zero.")).toBeVisible();
  await page.keyboard.type("Third", { delay: 40 });
  await expect.poll(() => saved(page, file)).toContain("Zero.\n\nFirst.\n\nSecond.\n\nThird\n");
  const blocks = page.locator(".nido-page-content .ProseMirror > *");
  await expect(blocks).toHaveText(["Zero.", "First.", "Second.", "Third"]);
});

test("the file put back to how it was opened, after a save: the editor shows it too", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "put-back", "First words.\n");
  await endOf(page, "First words.");
  await page.keyboard.type(" More", { delay: 40 });
  await expect.poll(() => saved(page, file)).toContain("First words. More\n");
  // The opened bytes, so the revision the Page was read at: as `git checkout` would put it back.
  await writeFile(file, opened);
  await expect(
    page.locator(".nido-page-content").getByText("First words.", { exact: true }),
  ).toBeVisible();
  await page.keyboard.type(" Again", { delay: 40 });
  await expect.poll(() => saved(page, file)).toContain("First words. Again\n");
});

test("words, Enter at once, a pause, then words: every save goes through", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "enter-pause", "First.\n\nSecond.\n");
  // In the middle of the Page, then at its end.
  await endOf(page, "First.");
  await page.keyboard.type(" a\n", { delay: 40 });
  await page.waitForTimeout(2000);
  await page.keyboard.type("more", { delay: 40 });
  await expect.poll(() => saved(page, file)).toContain("First. a\n\nmore\n\nSecond.\n");
  await endOf(page, "Second.");
  await page.keyboard.type(" b\n", { delay: 40 });
  await page.waitForTimeout(2000);
  await page.keyboard.type("last", { delay: 40 });
  await expect.poll(() => saved(page, file)).toContain("Second. b\n\nlast\n");
  await expect(page.getByText("Not saved", { exact: true })).toHaveCount(0);
});

test("after a web address is saved, typing goes on where the cursor was", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "address-cursor", "Para.\n\nNext.\n");
  await endOf(page, "Para.");
  await page.keyboard.type("\nsee https://example.com now", { delay: 40 });
  // Long enough for the save, and the read of the address as a link.
  await expect.poll(() => saved(page, file)).toContain("see https://example.com now\n\nNext.\n");
  await page.waitForTimeout(500);
  await page.keyboard.type(" and more", { delay: 40 });
  await expect
    .poll(() => saved(page, file))
    .toContain("see https://example.com now and more\n\nNext.\n");
  const blocks = page.locator(".nido-page-content .ProseMirror > *");
  await expect(blocks).toHaveText(["Para.", "see https://example.com now and more", "Next."]);
});

test("a typed web address, read back as a link, leaves every block in place, and saving goes on", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "web-address", "# Title\n\nPara.\n");
  await endOf(page, "Para.");
  // At a pace a person types, Enter included: keys sent with no time between them can land out
  // of order right after an Enter, faster than anyone types.
  for (const line of ["one", "see https://example.com now", "three", "four"]) {
    await page.keyboard.type(`\n${line}`, { delay: 40 });
  }
  await expect
    .poll(() => saved(page, file))
    .toContain("see https://example.com now\n\nthree\n\nfour\n");
  const blocks = page.locator(".nido-page-content .ProseMirror > *");
  await expect(blocks).toHaveText([
    "Title",
    "Para.",
    "one",
    "see https://example.com now",
    "three",
    "four",
  ]);
  await page.keyboard.type(" more");
  await expect.poll(() => saved(page, file)).toContain("four more\n");
  await expect(page.getByText("Not saved", { exact: true })).toHaveCount(0);
});

test("typing without a pause saves at least every ten seconds, not with every key", async ({
  page,
  nido,
}) => {
  test.setTimeout(90_000);
  const { file } = await openPage(page, nido, "no-pause", "Para.\n");
  const saves: number[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/items/document/edits")) saves.push(Date.now());
  });
  await endOf(page, "Para.");
  await page.keyboard.type("\n", { delay: 100 });
  // 25 seconds of letters, one every tenth of a second, with no pause.
  const started = Date.now();
  while (Date.now() - started < 25_000) await page.keyboard.type("abcdefghij", { delay: 100 });
  await expect.poll(() => saved(page, file)).toMatch(/\n(?:abcdefghij)+\n$/);
  // Two while typing (at 10s and 20s), and one a second after the last key.
  expect(saves.length).toBeGreaterThanOrEqual(3);
  expect(saves.length).toBeLessThanOrEqual(4);
});

test("Ctrl/⌘+S saves at once", async ({ page, nido }) => {
  const { file } = await openPage(page, nido, "save-key", "Words.\n");
  const sent = page.waitForRequest((request) => request.url().includes("/items/document/edits"));
  await endOf(page, "Words.");
  await page.keyboard.type("!");
  const at = Date.now();
  await page.keyboard.press(`${mod}+s`);
  await sent;
  // Well inside the second the save would otherwise wait for.
  expect(Date.now() - at).toBeLessThan(900);
  await expect.poll(() => saved(page, file)).toContain("Words.!\n");
});

// A table Core can't save takes no typing: `table-cell-keys.test.ts`, as no Markdown table opens
// that way. Typing in one it can save: `page-table-cells.e2e.ts`.
test("Ctrl/⌘+Shift+B types nothing special", async ({ page, nido }) => {
  const { file, opened } = await openPage(page, nido, "not-typed", `Plain words.\n\n${table}\n`);
  await endOf(page, "Plain words.");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press(`${mod}+Shift+b`);
  await page.keyboard.press("End");
  await page.keyboard.type(" more");
  await expect.poll(() => saved(page, file)).toContain("Plain words. more\n");
  expect(await readFile(file, "utf8")).toBe(opened.replace("Plain words.", "Plain words. more"));
});

test("a selection into a table takes the whole table; undo brings both back, also after the save", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "into-table",
    `Above the table.\n\n${table}\n\nBelow.\n`,
  );
  // A drag from inside the paragraph to the middle of the table.
  const from = await page.getByText("Above the table.").boundingBox();
  const to = await page.locator(".nido-page-content td").first().boundingBox();
  if (!from || !to) throw new Error("Both places expected on screen");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("Backspace");
  await expect(page.locator(".nido-page-content table")).toHaveCount(0);
  const deleted = await (async () => {
    await expect.poll(() => saved(page, file)).not.toContain("| a | b |");
    return readFile(file, "utf8");
  })();
  expect(deleted).toContain("Below.");

  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator(".nido-page-content table")).toHaveCount(1);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("select all and a letter: the file follows, and undo brings every block back byte for byte", async ({
  page,
  nido,
}) => {
  // Written as people write by hand, not as Nido writes, and with a block ID: undo after the
  // save brings back the exact text, not a rewrite.
  const id = "<!-- nido:block-id=019a0000-0000-7000-8000-0000000000e2 -->";
  const { file, opened } = await openPage(
    page,
    nido,
    "select-all",
    `Title\n=====\n\nOne __strong__ and *em* paragraph.\n\n${id}\nA line  \nwith a hard break.\n\n* star item\n* two\n\n${table}\n\nLast words.\n`,
  );
  await endOf(page, "Last words.");
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type("x");
  await expect.poll(() => saved(page, file)).not.toContain("Last words.");
  expect(await readFile(file, "utf8")).not.toContain("block-id");

  await page.keyboard.press(`${mod}+z`);
  await expect(page.getByText("Last words.")).toBeVisible();
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("a deletion across two paragraphs, saved, then undone: both come back byte for byte", async ({
  page,
  nido,
}) => {
  const id = "<!-- nido:block-id=019a0000-0000-7000-8000-0000000000e3 -->";
  const { file, opened } = await openPage(
    page,
    nido,
    "join-undo",
    `First __one__ here.\n\n${id}\nSecond *two* here.\n\nLast.\n`,
  );
  // From inside the first paragraph to inside the second: Backspace joins what's left. The
  // selection is checked in the editor before Backspace, and made again until it's there.
  const first = page.locator(".nido-page-content").getByText("First", { exact: false });
  await expect(async () => {
    await first.click();
    await page.keyboard.press("Home");
    for (let step = 0; step < "First ".length; step++) await page.keyboard.press("ArrowRight");
    await page.keyboard.down("Shift");
    for (let step = 0; step < "one here.".length + 1 + "Second ".length; step++) {
      await page.keyboard.press("ArrowRight");
    }
    await page.keyboard.up("Shift");
    expect(await editorSelection(page)).toEqual({
      from: { text: "First one here.", offset: "First ".length },
      to: { text: "Second two here.", offset: "Second ".length },
    });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press("Backspace");
  await expect.poll(() => saved(page, file)).toContain("First *two* here.\n\nLast.\n");
  expect(await readFile(file, "utf8")).not.toContain("block-id");

  await page.keyboard.press(`${mod}+z`);
  await expect(page.getByText("Second two here.")).toBeVisible();
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("deleting the paragraph between two lists shows one list at once; an edit below lands in place", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(
    page,
    nido,
    "two-lists",
    "- one\n- two\n\nBetween.\n\n- three\n\nBelow.\n",
  );
  await endOf(page, "Between.");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  // The file will read the two lists as one, and the editor joins them at once.
  await expect(page.locator(".nido-page-content ul")).toHaveCount(1);
  await expect.poll(() => saved(page, file)).not.toContain("Between.");
  await expect(page.locator(".nido-page-content ul")).toHaveCount(1);
  await endOf(page, "Below.");
  await page.keyboard.type(" Still below.");
  await expect.poll(() => saved(page, file)).toContain("Below. Still below.\n");
  expect(await readFile(file, "utf8")).toContain("- three\n\nBelow. Still below.\n");
});

test("type, leave the Page and come back: the text is there; typing again saves once, cleanly", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "come-back", "Start.\n");
  await endOf(page, "Start.");
  await page.keyboard.type(" Typed before leaving.");
  // Gone within the second the save waits for: the queue saves without the Page view.
  await openInExplorer(page, "inbox");
  await expect.poll(() => readFile(file, "utf8")).toContain("Typed before leaving.");
  await openInExplorer(page, "inbox", "come-back", "notes.md");
  await expect(page.getByText("Start. Typed before leaving.")).toBeVisible();

  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/items/document/edits")) saves.push(request.postData() ?? "");
  });
  await endOf(page, "Start. Typed before leaving.");
  await page.keyboard.type(" And after.");
  await expect.poll(() => saved(page, file)).toContain("Start. Typed before leaving. And after.\n");
  expect(saves).toHaveLength(1);
  expect(JSON.parse(saves[0]!)).not.toHaveProperty("startText");
});

test("a change on disk while typing shows, and the cursor stays in its block", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "outside", "First.\n\nSecond.\n");
  await endOf(page, "Second.");
  await page.keyboard.type(" Mine.");
  await expect.poll(() => saved(page, file)).toContain("Second. Mine.\n");

  const now = await readFile(file, "utf8");
  await writeFile(file, now.replace("First.", "First, changed outside."));
  await expect(page.getByText("First, changed outside.")).toBeVisible();
  await page.keyboard.type(" Again.");
  await expect.poll(() => saved(page, file)).toContain("Second. Mine. Again.\n");
  expect(await readFile(file, "utf8")).toContain("First, changed outside.");
});

test("lists: Enter, Tab, Shift+Tab and ticking a box save to the file", async ({ page, nido }) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "lists",
    "- [ ] Buy milk\n- [ ] Call home\n\n1. First\n2. Second\n",
  );
  await endOf(page, "Buy milk");
  await page.keyboard.type(" today");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bread");
  await page.keyboard.press("Tab");
  await page.getByRole("checkbox", { name: "To-do: Call home" }).click();
  await endOf(page, "Second");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Third");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened.replace(
        "- [ ] Buy milk\n- [ ] Call home\n\n1. First\n2. Second\n",
        "- [ ] Buy milk today\n  - [ ] Bread\n- [x] Call home\n\n1. First\n2. Second\n3. Third\n",
      ),
    );
});

test("deleting the paragraph between two numbered lists: one list at once, numbered through; undo brings both back", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "numbered",
    "1. One\n2. Two\n\nBetween.\n\n1. Three\n",
  );
  await endOf(page, "Between.");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const lists = page.locator(".nido-page-content ol");
  await expect(lists).toHaveCount(1);
  await expect(lists.locator("li")).toHaveCount(3);
  await expect.poll(() => saved(page, file)).toContain("1. One\n2. Two\n3. Three\n");
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect(page.getByText("Between.")).toBeVisible();
  await expect(lists).toHaveCount(2);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("a box ticked on disk while I edit the to-do's text: both are kept", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(
    page,
    nido,
    "ticked-elsewhere",
    "- [ ] Water plants\n- [ ] Rest\n",
  );
  await endOf(page, "Water plants");
  await page.keyboard.type(" on the balcony");
  // Before the save, which waits a second after typing.
  await writeFile(file, (await readFile(file, "utf8")).replace("- [ ] Water", "- [x] Water"));
  await expect
    .poll(() => saved(page, file))
    .toContain("- [x] Water plants on the balcony\n- [ ] Rest\n");
  await expect(
    page.getByRole("checkbox", { name: "To-do: Water plants on the balcony" }),
  ).toBeChecked();
});

test("Enter twice inside a list, a pause, then words: they go between two lists, and the file gets no stray blank line", async ({
  page,
  nido,
}) => {
  const lists = "- a\n- b\n- c\n\nPara.\n\n1. one\n2. two\n3. three\n\nMore.\n\n* [ ] x\n* [ ] y\n";
  const { file, opened } = await openPage(page, nido, "enter-twice", lists);
  // The list after the words is a new one: numbered from 1, with Core's own marker.
  const rounds: [string, string][] = [
    ["a", "mid"],
    ["one", "mid2"],
    ["x", "mid3"],
  ];
  for (const [after, words] of rounds) {
    const before = await saved(page, file);
    await endOf(page, after);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    // Long enough for a save: nothing is sent while the empty paragraph splits the list.
    await page.waitForTimeout(2_500);
    expect(await saved(page, file)).toBe(before);
    await page.keyboard.type(words);
    await expect.poll(() => saved(page, file)).toContain(`\n\n${words}\n\n`);
  }
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened.replace(
        lists,
        "- a\n\nmid\n\n- b\n- c\n\nPara.\n\n1. one\n\nmid2\n\n1. two\n2. three\n\nMore.\n\n* [ ] x\n\nmid3\n\n- [ ] y\n",
      ),
    );
  const blocks = page.locator(".nido-page-content .ProseMirror > *");
  await expect(blocks).toHaveText([
    "a",
    "mid",
    "bc",
    "Para.",
    "one",
    "mid2",
    "twothree",
    "More.",
    // A to-do's text comes after its box's name.
    /x$/u,
    "mid3",
    /y$/u,
  ]);
});

test("in a list item, the first Backspace below a divider selects it and the second removes it", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "divider-in-item",
    "- upper\n\n  ---\n\n  lower\n\nBetween.\n\n* last\n\n  ***\n\nBelow.\n",
  );
  const dividers = page.locator(".nido-page-content hr");
  await expect(dividers).toHaveCount(2);
  for (const [below, left] of [
    ["lower", 1],
    ["Below.", 0],
  ] as const) {
    await startOf(page, below);
    await page.keyboard.press("Backspace");
    await expect(page.locator(".nido-page-content hr.ProseMirror-selectednode")).toHaveCount(1);
    await page.keyboard.press("Backspace");
    await expect(dividers).toHaveCount(left);
  }
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("\n  ---\n", "").replace("\n  ***\n", ""));
});

test("a code block: typing, Enter and Tab save to the file with its language; the arrow keys leave it", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "typed-code",
    "Above.\n\n```ts\nconst a = 1;\n```\n\nBelow.\n\n```\nlast\n```\n",
  );
  // The code shows colored, as it did before it could be typed in.
  await expect(page.locator(".nido-page-content pre span[class^='mtk']").first()).toBeVisible();
  await endOf(page, "const a = 1;");
  await page.keyboard.press("Enter");
  await page.keyboard.type("if (a) {");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("go();");
  const code = "const a = 1;\nif (a) {\n  go();";
  await expect
    .poll(() => editorSelection(page))
    .toEqual({
      from: { text: code, offset: code.length },
      to: { text: code, offset: code.length },
    });
  // Down from the code's last line into the paragraph below, up from it into the code.
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => cursorBlock(page)).toBe("Below.");
  await page.keyboard.press("Home");
  await page.keyboard.type("Then ");
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => cursorBlock(page)).toBe(code);
  // Saved first, as in the quote's journey, so the keys below don't come the moment a save goes.
  await expect.poll(() => saved(page, file)).toContain("Then Below.");
  // Down from the code at the end of the Page: a new paragraph below it.
  await endOf(page, "last");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("After.");
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened
        .replace("const a = 1;\n", `${code}\n`)
        .replace("Below.", "Then Below.")
        .replace(/```\n$/, "```\n\nAfter.\n"),
    );
  await page.reload();
  await expect(page.locator(".nido-page-content pre").first()).toHaveText(code);
});

test("a long line of code wraps, and the arrow keys move by row on screen before they leave the code @layout", async ({
  page,
  nido,
}) => {
  const long = `const words = [${"'word', ".repeat(60)}];`;
  const { file, opened } = await openPage(
    page,
    nido,
    "wrapped-code",
    `\`\`\`ts\n${long}\n\`\`\`\n`,
  );
  const code = page.locator(".nido-page-content pre code");
  const box = await code.boundingBox();
  const lineHeight = await code.evaluate((element) =>
    parseFloat(getComputedStyle(element).lineHeight),
  );
  // The line takes several rows on screen.
  expect(box?.height ?? 0).toBeGreaterThan(lineHeight * 2);
  const paragraphs = page.locator(".nido-page-content .ProseMirror > p");
  const offset = async () => {
    const selection: unknown = await page.evaluate(`(() =>
      document.querySelector(".nido-page-content .ProseMirror")?.editor?.state.selection.$from
        .parentOffset ?? null)()`);
    return typeof selection === "number" ? selection : null;
  };
  // In the middle of the first row: at a row's edge, the place where a line wraps is the end of
  // one row and the start of the next.
  let start = 0;
  await expect(async () => {
    await code.click({ position: { x: (box?.width ?? 0) / 3, y: lineHeight / 2 } });
    expect(await cursorBlock(page)).toBe(long);
    start = (await offset()) ?? 0;
    expect(start).toBeGreaterThan(0);
  }).toPass({ timeout: 10_000 });
  // Down a row, and up again: still in the code, with no paragraph added.
  await page.keyboard.press("ArrowDown");
  await expect.poll(offset).toBeGreaterThan(start);
  expect(await cursorBlock(page)).toBe(long);
  await page.keyboard.press("ArrowUp");
  await expect.poll(offset).toBe(start);
  expect(await cursorBlock(page)).toBe(long);
  await expect(paragraphs).toHaveCount(0);
  // Down row by row: the last row leaves the code for a new paragraph below it.
  for (let row = 0; row < 40 && (await cursorBlock(page)) === long; row++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(paragraphs).toHaveCount(1);
  await page.keyboard.type("After.");
  await expect.poll(() => saved(page, file)).toBe(`${opened}\nAfter.\n`);
});

test("a code block in a list item takes typing and Enter, and keeps the item's indent in the file", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "code-in-item",
    "- item\n\n  ```sh\n  echo hi\n  ```\n- next\n",
  );
  await endOf(page, "echo hi");
  await page.keyboard.press("Enter");
  await page.keyboard.type("echo bye");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("  echo hi\n", "  echo hi\n  echo bye\n"));
});

test("a quote takes typing; Enter starts a new paragraph in it, and Enter on an empty one leaves it", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "quote", "Plain.\n\n> A quote\n\nAfter.\n");
  await endOf(page, "A quote");
  await page.keyboard.type(" here");
  await page.keyboard.press("Enter");
  await page.keyboard.type("More");
  // Saved first, so the keys below don't come the moment a save goes: a letter typed a few
  // milliseconds after Enter makes a block can then be read with the cursor still before it. The
  // save keeps what's typed in order (`page-save.test.ts`); reading typed text is another matter.
  await expect.poll(() => saved(page, file)).toContain("> More\n");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Out.");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("> A quote\n", "> A quote here\n>\n> More\n\nOut.\n"));
});

test("letters typed right after Enter takes an item out of a list, the moment a save goes, land in order", async ({
  page,
  nido,
}) => {
  const rounds = 10;
  // Each round waits for a save, about a second after the last key.
  test.setTimeout(120_000);
  const text = Array.from({ length: rounds }, (_, n) => `- item ${n}\n\nPara ${n}.\n`).join("\n");
  const { file } = await openPage(page, nido, "typed-order", text);
  for (let n = 0; n < rounds; n++) {
    await endOf(page, `item ${n}`);
    await page.keyboard.press("Enter");
    await page.keyboard.type("More");
    await page.keyboard.press("Enter");
    // The letters come as the save of "More" goes, when the browser is busiest: the moment the
    // editor read a letter with the cursor still before it.
    await page.waitForRequest("**/items/document/edits");
    await page.keyboard.press("Enter");
    await page.keyboard.type(`Out ${n}.`);
    const end = { text: `Out ${n}.`, offset: `Out ${n}.`.length };
    await expect.poll(() => editorSelection(page)).toEqual({ from: end, to: end });
  }
  const written = await saved(page, file);
  for (let n = 0; n < rounds; n++) expect(written).toContain(`- More\n\nOut ${n}.\n`);
});

test("a character composed with an input method right after Enter goes in at the cursor, and typing goes on after it", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "composed",
    "Plain.\n\n- An item\n\nAfter.\n",
  );
  await endOf(page, "An item");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  // As an input method composes: "k", then "ka", shown as "か", then taken.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "k", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "か" });
  await page.keyboard.type("é.");
  const end = { text: "かé.", offset: 3 };
  await expect.poll(() => editorSelection(page)).toEqual({ from: end, to: end });
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("- An item\n", "- An item\n\nかé.\n"));
});

test("callouts, written both ways, and a named block take typing in their bodies; their first lines stay as written", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callouts",
    "Plain.\n\n> [!NOTE] Title\n> first\n\n:::{tip} Fenced\nsecond\n:::\n\n:::{details} More\nhidden\n:::\n\nAfter.\n",
  );
  // Enter at the end of the title starts the body: an empty line, which sends nothing.
  await endOf(page, "Title");
  await page.keyboard.press("Enter");
  await endOf(page, "second");
  await page.keyboard.type("!");
  await endOf(page, "hidden");
  await page.keyboard.type("!");
  await endOf(page, "first");
  await page.keyboard.type(" one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Next");
  // Saved first, as in the quote's journey, so the keys below don't come the moment a save goes.
  await expect.poll(() => saved(page, file)).toContain("> Next\n");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Out.");
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened
        .replace("> first\n", "> first one\n>\n> Next\n\nOut.\n")
        .replace("second\n", "second!\n")
        .replace("hidden\n", "hidden!\n"),
    );
});

test("a callout's kind picked from its label, and a title typed, save its first line, written both ways; turned into a quote, it keeps its title @layout", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-kind",
    "Intro.\n\n> [!NOTE]\n> Quoted body.\n\n:::{tip}\nFenced body.\n:::\n\n> [!CAUTION] Mind the gap\n> Last body.\n\nAfter.\n",
  );
  const callout = (words: string) =>
    page.locator(".nido-page-content aside.nido-callout").filter({ hasText: words });
  const pick = async (words: string, row: string) => {
    await callout(words).locator(".nido-callout-kind [data-pick]").click();
    const menu = page.getByRole("menu", { name: "Callout kind" });
    await menu
      .getByRole(row === "Turn into quote" ? "menuitem" : "menuitemradio", { name: row })
      .click();
    await expect(menu).toBeHidden();
  };
  await pick("Quoted body.", "Warning");
  await expect(callout("Quoted body.").locator(".nido-callout-kind")).toHaveText("Warning");
  await callout("Quoted body.").locator("[data-callout-title]").click();
  await page.keyboard.type("Before you go");
  await pick("Fenced body.", "Important");
  await callout("Fenced body.").locator("[data-callout-title]").click();
  await page.keyboard.type("Fenced title");
  await pick("Last body.", "Turn into quote");
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened
        .replace("> [!NOTE]\n", "> [!WARNING] Before you go\n")
        .replace(":::{tip}\n", ":::{important} Fenced title\n")
        .replace("> [!CAUTION] Mind the gap\n", "> Mind the gap\n>\n"),
    );
});

test("Tab reaches a callout's label, Enter or Space opens its kind menu, Escape gives the focus back, and after a pick typing goes into the callout", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-kind-keys",
    "Intro.\n\n> [!NOTE] Heads up\n> Body.\n\nAfter.\n",
  );
  const label = page.locator(".nido-page-content .nido-callout-kind [data-pick]");
  const menu = page.getByRole("menu", { name: "Callout kind" });
  await endOf(page, "Intro.");
  await page.keyboard.press("Tab");
  await expect(label).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(label).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(label).toBeFocused();
  await expect(label).toHaveAttribute("aria-expanded", "false");

  await page.keyboard.press(" ");
  await expect(menu).toBeVisible();
  // Note, Tip, Important, Warning.
  for (let row = 0; row < 4; row++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(label).toHaveText("Warning");
  // The cursor is at the start of the callout's title.
  await page.keyboard.type("Now ");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("> [!NOTE] Heads up\n", "> [!WARNING] Now Heads up\n"));
});

test("a fenced callout's body emptied and saved can be typed in again after a reload, inside its fence", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-emptied",
    "Intro.\n\n:::{tip}\nTip body.\n:::\n\nBelow.\n",
  );
  await endOf(page, "Tip body.");
  for (let letter = 0; letter < "Tip body.".length; letter++) {
    await page.keyboard.press("Backspace");
  }
  await expect.poll(() => saved(page, file)).toBe(opened.replace("Tip body.\n", "\n"));
  // Read again, the callout has no blocks: it still has a line to type in.
  await page.reload();
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  await page
    .locator(".nido-page-content [data-callout-body] p:not([data-callout-title])")
    .first()
    .click();
  await page.keyboard.type("New");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("Tip body.\n", "New\n"));
});

test("undo of a callout typed in and removed puts it back written as it was: its fence, option lines and kind's letters", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-undo",
    "Intro.\n\n:::{warning} Fenced title\n:class: wide\n\nBody.\n:::\n\n> [!important]\n> Imp.\n\nBelow.\n",
  );
  await endOf(page, "Body.");
  await page.keyboard.type("!");
  await endOf(page, "Imp.");
  await page.keyboard.type("!");
  const typed = opened.replace("Body.\n", "Body.!\n").replace("Imp.\n", "Imp.!\n");
  await expect.poll(() => saved(page, file)).toBe(typed);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect.poll(() => saved(page, file)).not.toContain("Body");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(page, file)).toBe(typed);
});

test("keys at a callout's edges never take the block above, nor join two callouts", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-edges",
    "Plain above.\n\n> [!NOTE] Title\n> Body.\n\n> [!NOTE]\n> First.\n\n:::{tip}\nSecond.\n:::\n\nAfter.\n",
  );
  // Backspace twice at the start of a title: the paragraph above stays.
  await startOf(page, "Title");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  // Backspace at the start of a body right below another callout, and Delete at the end of the
  // callout above it: the two stay apart.
  await startOf(page, "Second.");
  await page.keyboard.press("Backspace");
  await endOf(page, "First.");
  await page.keyboard.press("Delete");
  await endOf(page, "After.");
  await page.keyboard.type("!");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("After.\n", "After.!\n"));
});

test("Backspace in an empty callout's line takes the line away and writes nothing, the cursor going to its title; so does it in a callout just emptied", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "callout-empty-line",
    "Plain above.\n\n:::{tip}\n:::\n\nMiddle.\n\n> [!NOTE]\n> Gone.\n\nAfter.\n",
  );
  const lines = page.locator(".nido-page-content [data-callout-body] p:not([data-callout-title])");
  const title = (words: string) =>
    page
      .locator(".nido-page-content aside.nido-callout")
      .filter({ hasText: words })
      .locator("[data-callout-title]");
  // The empty callout's line: Backspace takes it away, and the cursor goes to its empty title.
  await expect(lines).toHaveCount(2);
  await lines.first().click();
  await expect.poll(() => cursorBlock(page)).toBe("");
  await page.keyboard.press("Backspace");
  await expect(lines).toHaveCount(1);
  await page.keyboard.type("Heads up");
  await expect(title("Heads up")).toHaveText("Heads up");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace(":::{tip}\n", ":::{tip} Heads up\n"));
  // A callout emptied by Backspace, saved, then one Backspace more: its line goes too.
  await endOf(page, "Gone.");
  for (let letter = 0; letter < "Gone.".length; letter++) await page.keyboard.press("Backspace");
  const emptied = await expect
    .poll(() => saved(page, file))
    .not.toContain("Gone.")
    .then(() => readFile(file, "utf8"));
  await page.keyboard.press("Backspace");
  await expect(lines).toHaveCount(0);
  await expect.poll(() => cursorBlock(page)).toBe("");
  await page.keyboard.type("Was here");
  await expect(title("Was here")).toHaveText("Was here");
  await expect
    .poll(() => saved(page, file))
    .toBe(emptied.replace("> [!NOTE]", "> [!NOTE] Was here"));
});

test("a named block's body takes typing, and emptied and saved takes it again after a reload; its first line and option lines stay", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "named-block-body",
    "Intro.\n\n:::{details}   More\n:open:\n\nBody.\n:::\n\nBelow.\n",
  );
  await endOf(page, "Body.");
  await page.keyboard.type("!");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two.");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("Body.\n", "Body.!\n\nTwo.\n"));
  // Backspace at the start of the body leaves it and the paragraph above as they are.
  await startOf(page, "Body.!");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  // Emptied, saved and read again: it still has a line to type in, inside its fence.
  await endOf(page, "Two.");
  for (let letter = 0; letter < "Body.!Two.".length + 1; letter++) {
    await page.keyboard.press("Backspace");
  }
  await expect.poll(() => saved(page, file)).not.toContain("Body.");
  await page.reload();
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  await page.locator(".nido-page-content [data-fence-body] p").first().click();
  await page.keyboard.type("New");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("Body.\n", "New\n"));
});

test("option lines that run straight into a body's text stay as written when it's typed in, removed and undone", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "named-block-run-in",
    "Intro.\n\n:::{figure} img.png\n:alt: A picture\n:width: 50%\nCaption body.\n:::\n\n:::{tip} Title\n:class: wide\nTip body.\n:::\n\nBelow.\n",
  );
  // Core reads the option lines as the first lines of the body's paragraph, as the Page shows it.
  for (const block of [":alt: A picture\n:width: 50%\nCaption body.", ":class: wide\nTip body."]) {
    const last = block.slice(block.lastIndexOf("\n") + 1);
    await expect(async () => {
      // Near the paragraph's bottom, so the click lands on its last line, and End goes to its end.
      const paragraph = page.locator(".nido-page-content p", { hasText: last });
      const box = (await paragraph.boundingBox())!;
      await paragraph.click({ position: { x: 4, y: box.height - 4 } });
      await page.keyboard.press("End");
      const end = { text: block, offset: block.length };
      expect(await editorSelection(page)).toEqual({ from: end, to: end });
    }).toPass({ timeout: 10_000 });
    await page.keyboard.type("!");
  }
  const typed = opened
    .replace("Caption body.", "Caption body.!")
    .replace("Tip body.", "Tip body.!");
  await expect.poll(() => saved(page, file)).toBe(typed);
  // A letter typed at the end of the first option line, then taken out again.
  const caption = ":alt: A picture\n:width: 50%\nCaption body.!";
  await expect(async () => {
    const paragraph = page.locator(".nido-page-content p", { hasText: "Caption body.!" });
    await paragraph.click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("End");
    const end = { text: caption, offset: ":alt: A picture".length };
    expect(await editorSelection(page)).toEqual({ from: end, to: end });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.type("s");
  await expect.poll(() => saved(page, file)).toBe(typed.replace("A picture", "A pictures"));
  await page.keyboard.press("Backspace");
  await expect.poll(() => saved(page, file)).toBe(typed);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect.poll(() => saved(page, file)).not.toContain("Caption");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(page, file)).toBe(typed);
});

test("undo of a named block typed in and removed puts it back written as it was, its option lines kept", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "named-block-undo",
    "Intro.\n\n:::{details} More\n:open:\n\nBody.\n:::\n\nBelow.\n",
  );
  await endOf(page, "Body.");
  await page.keyboard.type("!");
  const typed = opened.replace("Body.\n", "Body.!\n");
  await expect.poll(() => saved(page, file)).toBe(typed);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect.poll(() => saved(page, file)).not.toContain("Body");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => saved(page, file)).toBe(typed);
});

test("ticking a to-do on a touch screen leaves the keyboard closed; with a mouse the Page takes the focus @layout", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "tick-focus", "- [ ] Water plants\n");
  const touch = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  const box = page.getByRole("checkbox", { name: "To-do: Water plants" });
  if (touch) await box.tap();
  else await box.click();
  await expect(box).toBeChecked();
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("- [ ] Water plants", "- [x] Water plants"));
  // The focus in the Page is what opens the keyboard on a touch screen.
  const editorFocused = () =>
    page.evaluate(() => document.activeElement?.closest(".ProseMirror") != null);
  expect(await editorFocused()).toBe(!touch);
});

test("an item nested in a to-do, a bullet or a number sits as close to its parent as to the item after @layout", async ({
  page,
  nido,
}) => {
  // At the top of the Home, whose few rows the Explorer always draws: the inbox fills up with the
  // folders of the journeys before, and the Explorer draws only the rows near the screen.
  await writeFile(
    nido.at("nested-rhythm.md"),
    "- [ ] Todo one\n  - [ ] Todo two\n    - [ ] Todo three\n- [ ] Todo four\n\n" +
      "Between.\n\n- Bullet one\n  - Bullet two\n- Bullet three\n\n" +
      "More.\n\n1. Number one\n   1. Number two\n2. Number three\n",
  );
  await page.goto(nido.nestPath);
  await openInExplorer(page, "nested-rhythm.md");
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  const box = async (words: string) => {
    const found = await page.getByText(words, { exact: true }).boundingBox();
    if (found === null) throw new Error(`"${words}" isn't shown`);
    return found;
  };
  /** The space between the line saying `above` and the one saying `below`. */
  const gap = async (above: string, below: string) => {
    const [top, bottom] = [await box(above), await box(below)];
    return bottom.y - (top.y + top.height);
  };
  for (const [parent, child, next] of [
    ["Todo one", "Todo two", "Todo four"],
    ["Todo two", "Todo three", "Todo four"],
    ["Bullet one", "Bullet two", "Bullet three"],
    ["Number one", "Number two", "Number three"],
  ] as const) {
    const under = await gap(parent, child);
    // The item after a nested one sits below everything nested in it.
    const last = child === "Todo two" ? "Todo three" : child;
    expect(Math.abs(under - (await gap(last, next)))).toBeLessThanOrEqual(1);
  }
});

test("Markdown typed at the start of blocks and while typing becomes blocks and marks, and the file writes them", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "markdown-typing", "Start.\n");
  await endOf(page, "Start.");
  // Every key at once, as fast typing sends them.
  for (const line of ["# Title", "- one", "", "1. first", "", "[] task", "", "> quoted", "", ""]) {
    await page.keyboard.press("Enter");
    await page.keyboard.type(line);
  }
  await page.keyboard.type("---");
  await page.keyboard.type("Say **bold**, *it*, ~~gone~~ and `code`.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```ts");
  await page.keyboard.press("Enter");
  await page.keyboard.type("let a;");
  const content = page.locator(".nido-page-content .ProseMirror");
  await expect(content.locator("> *")).toHaveCount(9);
  await expect(content.locator("> h1")).toHaveText("Title");
  await expect(content.locator("> ul:not([data-type]) li")).toHaveText("one");
  await expect(content.locator("> ol li")).toHaveText("first");
  await expect(content.locator("> ul[data-type=taskList] li")).toHaveText(/task$/u);
  await expect(content.locator("> blockquote")).toHaveText("quoted");
  await expect(content.locator("> hr")).toHaveCount(1);
  await expect(content.locator("strong")).toHaveText("bold");
  await expect(content.locator("em")).toHaveText("it");
  await expect(content.locator("s")).toHaveText("gone");
  await expect(content.locator("p code")).toHaveText("code");
  await expect(content.locator("> [data-nido-code] pre")).toHaveText("let a;");
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened.replace(
        "Start.\n",
        "Start.\n\n# Title\n\n- one\n\n1. first\n\n- [ ] task\n\n> quoted\n\n---\n\nSay **bold**, *it*, ~~gone~~ and `code`.\n\n```ts\nlet a;\n```\n",
      ),
    );
});

test("Backspace right after Markdown puts it back as typed, also once a save has answered", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "markdown-undo", "Start.\n");
  await endOf(page, "Start.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("# ");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("not a heading");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Say **bold**");
  // The save of the bold word goes, and its answer comes, before the Backspace.
  await page.waitForResponse("**/items/document/edits");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(" as typed");
  const content = page.locator(".nido-page-content .ProseMirror");
  await expect(content.locator("h1, strong")).toHaveCount(0);
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened.replace("Start.\n", "Start.\n\n\\# not a heading\n\nSay \\*\\*bold\\*\\* as typed\n"),
    );
  // Backspace after anything else takes a letter.
  await page.keyboard.press("Enter");
  await page.keyboard.type("- item");
  await page.keyboard.press("Backspace");
  await expect(content.locator("> ul li")).toHaveText("ite");
});

test("Markdown typed the moment a save answers, and with a composed character after it, lands as typed", async ({
  page,
  nido,
}) => {
  const rounds = 8;
  // Each round waits for a save, about a second after the last key.
  test.setTimeout(120_000);
  const text = Array.from({ length: rounds }, (_, n) => `Para ${n}.\n`).join("\n");
  const { file } = await openPage(page, nido, "markdown-saving", text);
  const kinds = ["# ", "- ", "1. ", "> "] as const;
  for (let n = 0; n < rounds; n++) {
    await endOf(page, `Para ${n}.`);
    await page.keyboard.press("Enter");
    await page.keyboard.type("More");
    // The keys come as the save of "More" answers and the editor counts its keys again.
    await page.waitForResponse("**/items/document/edits");
    await page.keyboard.press("Enter");
    await page.keyboard.type(`${kinds[n % kinds.length]}Item **${n}** done`);
    const end = { text: `Item ${n} done`, offset: `Item ${n} done`.length };
    await expect.poll(() => editorSelection(page)).toEqual({ from: end, to: end });
  }
  // A character an input method composes right after Markdown goes into the block it made.
  await endOf(page, "Para 0.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("> ");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "k", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "か" });
  await page.keyboard.type("é.");
  const composed = { text: "かé.", offset: 3 };
  await expect.poll(() => editorSelection(page)).toEqual({ from: composed, to: composed });
  const written = await saved(page, file);
  const marks = ["# ", "- ", "1. ", "> "];
  for (let n = 0; n < rounds; n++) {
    expect(written).toContain(`More\n\n${marks[n % marks.length]}Item **${n}** done\n`);
  }
  expect(written).toContain("Para 0.\n\n> かé.\n\nMore\n");
});

test("the formatting and block keys save to the file as Markdown", async ({ page, nido }) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "keys",
    "Words here.\n\nTitle\n\nItem\n\nQuoted\n\nCode\n",
  );
  await endOf(page, "Words here.");
  await page.keyboard.press("Shift+Home");
  // The key goes to the selection the editor has, so it waits for the line to be selected.
  const line = { text: "Words here.", offset: 0 };
  await expect
    .poll(() => editorSelection(page))
    .toEqual({ from: line, to: { ...line, offset: "Words here.".length } });
  await page.keyboard.press("ControlOrMeta+KeyB");
  await endOf(page, "Title");
  await page.keyboard.press("ControlOrMeta+Alt+Digit2");
  await endOf(page, "Item");
  await page.keyboard.press("ControlOrMeta+Shift+Digit8");
  await endOf(page, "Quoted");
  await page.keyboard.press("ControlOrMeta+Shift+Period");
  await endOf(page, "Code");
  await page.keyboard.press("ControlOrMeta+Alt+KeyC");
  await expect
    .poll(() => saved(page, file))
    .toBe(
      opened.replace(
        "Words here.\n\nTitle\n\nItem\n\nQuoted\n\nCode\n",
        "**Words here.**\n\n## Title\n\n- Item\n\n> Quoted\n\n```\nCode\n```\n",
      ),
    );
});

test("a paragraph with a block ID made a list and a heading by their keys keeps its ID in the file", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "keys-ids",
    "<!-- nido:block-id=01900000-0000-7000-8000-0000000000a1 -->\nIntro\n\n<!-- nido:block-id=01900000-0000-7000-8000-0000000000a2 -->\nNext\n",
  );
  await endOf(page, "Intro");
  await page.keyboard.press("ControlOrMeta+Shift+Digit8");
  await endOf(page, "Next");
  await page.keyboard.press("ControlOrMeta+Alt+Digit1");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("\nIntro\n", "\n- Intro\n").replace("\nNext\n", "\n# Next\n"));
});

test("a heading with a block ID made a list by its key saves, with the ID line above the list", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "keys-heading-id",
    "<!-- nido:block-id=01900000-0000-7000-8000-0000000000a3 -->\n## Head one\n\nAfter\n",
  );
  await endOf(page, "Head one");
  await page.keyboard.press("ControlOrMeta+Shift+Digit8");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("## Head one", "- Head one"));
  await endOf(page, "After");
  await page.keyboard.type(" more");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace("## Head one", "- Head one").replace("After\n", "After more\n"));
});

test("the code block key keeps a line's wiki link, picture, link and bold as Markdown text", async ({
  page,
  nido,
}) => {
  const line =
    "See [[Other page]] and ![pic](pic.png) and [a link](https://example.com) **bold** end.";
  const { file, opened } = await openPage(page, nido, "keys-code-text", `${line}\n`);
  await page.locator(".nido-page-content p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+Alt+KeyC");
  await expect
    .poll(() => saved(page, file))
    .toBe(opened.replace(`${line}\n`, `\`\`\`\n${line}\n\`\`\`\n`));
});

test("a list made by its key keeps its block ID at the next list key after its save", async ({
  page,
  nido,
}) => {
  const id = "<!-- nido:block-id=01900000-0000-7000-8000-0000000000a4 -->";
  const { file, opened } = await openPage(
    page,
    nido,
    "keys-ids-again",
    `${id}\n## Head one\n\n${id.replace("a4", "a5")}\nPara one\n`,
  );
  await endOf(page, "Head one");
  await page.keyboard.press("ControlOrMeta+Shift+Digit8");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("## Head one", "- Head one"));
  await page.keyboard.press("ControlOrMeta+Shift+Digit8");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("## Head one", "Head one"));

  await endOf(page, "Para one");
  await page.keyboard.press("ControlOrMeta+Shift+Digit9");
  const todo = opened.replace("## Head one", "Head one").replace("\nPara one", "\n- [ ] Para one");
  await expect.poll(() => saved(page, file)).toBe(todo);
  await page.keyboard.press("ControlOrMeta+Shift+Digit7");
  await expect.poll(() => saved(page, file)).toBe(todo.replace("- [ ] Para one", "1. Para one"));
});

test("a paragraph with a block ID made bulleted then numbered at once keeps its ID", async ({
  page,
  nido,
}) => {
  const id = "<!-- nido:block-id=01900000-0000-7000-8000-0000000000a6 -->";
  const { file, opened } = await openPage(page, nido, "keys-ids-switch", `${id}\nIntro\n`);
  await endOf(page, "Intro");
  await page.keyboard.press("ControlOrMeta+Shift+Digit8");
  await page.keyboard.press("ControlOrMeta+Shift+Digit7");
  await expect.poll(() => saved(page, file)).toBe(opened.replace("\nIntro\n", "\n1. Intro\n"));
});

test("typing in a Page copied inside a Git repository saves the copy, not the Page it came from", async ({
  page,
  nido,
}) => {
  // Inside a repository, a Page's ID is kept in Nido's records; the copy's file keeps the ID it
  // was copied with, and opening the copy records its own.
  const original = nido.at("code/app/plan.md");
  const copy = nido.at("code/app/plan-copy.md");
  // As in CI, where other journeys' saves leave the Home a catalog index older than this Page.
  await refreshNestCatalog(nido.personal.path, { source: "daemon" });
  await writeFile(
    original,
    "---\nnido:\n  schema: nido.page.v1\n  id: 01937a4e-5b6c-7d8e-9f01-23456789abcd\n---\nThe plan.\n",
  );
  await page.goto(nido.nestPath);
  await openInExplorer(page, "code", "app", "plan.md");
  await expect(page.locator(".nido-page-content").getByText("The plan.")).toBeVisible();
  const kept = await readFile(original, "utf8");
  // What the daemon does once the Page is there; journeys run without it. Until the catalog has
  // the original, a copy of it is listed with the original's ID, and a click opens the original.
  await refreshNestCatalog(nido.personal.path, { source: "daemon" });

  await copyFile(original, copy);
  await openInExplorer(page, "code", "app", "plan-copy.md");
  await expect(page).toHaveURL(/\/p\/plan-copy-md-[0-9a-f]{32}/);
  await expect(page.locator(".nido-page-content [contenteditable=true]")).toBeVisible();
  await endOf(page, "The plan.");
  await page.keyboard.type(" Copied.");
  await expect.poll(() => saved(page, copy)).toContain("The plan. Copied.\n");
  expect(await readFile(original, "utf8")).toBe(kept);
});

// With 200 lines, the last block is far enough off screen that Chrome used to skip its layout.
// Typing X then left the entire last line after the X.
test("Ctrl+Shift+End on a long Page selects to its very end, and typing replaces all of it", async ({
  page,
  nido,
}) => {
  const lines = Array.from({ length: 200 }, (_, index) => `Line ${index + 1}.`).join("\n\n");
  const { file } = await openPage(page, nido, "select-to-end", `Top line here.\n\n${lines}\n`);
  await startOf(page, "Top line here.");
  await page.keyboard.press("ControlOrMeta+Shift+End");
  await expect
    .poll(() => editorSelection(page))
    .toMatchObject({ to: { text: "Line 200.", offset: "Line 200.".length } });
  await page.keyboard.type("X");
  await expect.poll(() => saved(page, file)).toMatch(/\nX\n$/);
});
