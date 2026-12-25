import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { endOf, mod, openPage, saved } from "../support/page-typing.js";
import { expect, test } from "../support/fixtures.js";

/**
 * Pasting into a Page: what a paste keeps becomes real blocks, the rest arrives as text, and the
 * file says what the Page shows, also after a reload. Each journey uses a folder of its own.
 */

const editable = (page: Page) => page.locator(".nido-page-content [contenteditable=true]");

/** Pastes `data` (a clipboard's types and their text) where the cursor is, as the browser does. */
async function paste(page: Page, data: Record<string, string>) {
  await editable(page).evaluate((element, data) => {
    const clipboard = new DataTransfer();
    for (const [type, value] of Object.entries(data)) clipboard.setData(type, value);
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
    );
  }, data);
}

/** What copying the Page's whole text puts on the clipboard, as the browser asks the editor. */
async function copyAll(page: Page): Promise<Record<string, string>> {
  await editable(page).click();
  await page.keyboard.press(`${mod}+a`);
  return editable(page).evaluate((element) => {
    const clipboard = new DataTransfer();
    element.dispatchEvent(
      new ClipboardEvent("copy", { clipboardData: clipboard, bubbles: true, cancelable: true }),
    );
    return Object.fromEntries(clipboard.types.map((type) => [type, clipboard.getData(type)]));
  });
}

/** The Page's blocks, the tag and text of each, as shown. */
const shown = (page: Page) =>
  page
    .locator(".nido-page-content .ProseMirror > *")
    .evaluateAll((blocks) =>
      blocks.map((block) => `${block.tagName.toLowerCase()}: ${block.textContent ?? ""}`),
    );

/** Reloads the Page and checks it shows what it showed before: the file holds every block. */
async function sameAfterReload(page: Page) {
  const before = await shown(page);
  await page.reload();
  await expect(editable(page)).toBeVisible();
  await expect.poll(() => shown(page)).toEqual(before);
}

test("part of a web article pasted in arrives as blocks, its table as a table", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(page, nido, "paste-web", "Before.\n");
  await endOf(page, "Before.");
  await page.keyboard.press("Enter");
  await paste(page, {
    "text/html": [
      "<meta charset='utf-8'><h2>Trip notes</h2>",
      '<p>Some <strong>bold</strong>, <em>italic</em>, <code>x = 1</code> and <a href="https://example.com/a">a link</a>.</p>',
      "<ul><li>One</li><li>Two</li></ul>",
      "<blockquote><p>Quoted.</p></blockquote>",
      '<pre><code class="language-ts">const a = 1;</code></pre>',
      "<table><tr><th>Day</th><th>Buy</th><th>When</th></tr><tr><td>Mon</td><td><ul><li>milk</li><li>eggs</li></ul></td><td>am</td></tr><tr><td colspan='2'>Rest day</td><td>all</td></tr><tr><td rowspan='2'>Tue</td><td>tea</td><td>pm</td></tr><tr><td>jam</td><td>eve</td></tr></table>",
      '<p><img src="https://example.com/p.png" alt="the map"> <span style="color:red">red</span></p>',
    ].join(""),
    "text/plain": "Trip notes\nSome bold …",
  });
  const text = await expect
    .poll(() => saved(page, file))
    .toContain("## Trip notes\n")
    .then(() => readFile(file, "utf8"));
  const body = text.slice(opened.length - "Before.\n".length);
  expect(body).toContain("Some **bold**, *italic*, `x = 1` and [a link](https://example.com/a).");
  expect(body).toMatch(/^- One\n- Two$/mu);
  expect(body).toContain("> Quoted.");
  expect(body).toContain("```ts\nconst a = 1;\n```");
  // A cell's list items are lines of their own, each after a bullet.
  expect(body).toMatch(/^\| Day +\| Buy +\| When \|$/mu);
  expect(body).toMatch(/^\| Mon +\| • milk<br>• eggs \| am +\|$/mu);
  // A cell spanning two columns keeps its words in the first; the second stays empty in place.
  expect(body).toMatch(/^\| Rest day \| +\| all +\|$/mu);
  // A cell spanning two rows keeps its words in the first; the one under it stays empty in place.
  expect(body).toMatch(/^\| +\| jam +\| eve +\|$/mu);
  expect(body).toContain("the map red");
  await expect(page.locator(".nido-page-content table")).toHaveCount(1);
  await expect(page.locator(".nido-page-content h2")).toHaveText("Trip notes");
  await sameAfterReload(page);
});

test("a copy from another Page pasted in keeps its blocks, and the other Page stays as it was", async ({
  page,
  nido,
}) => {
  const source = await openPage(
    page,
    nido,
    "paste-from",
    "# Plan\n\n- Pack **bags**\n- Book [train](https://example.com/t)\n\n> Said.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n",
  );
  const copied = await copyAll(page);
  expect(copied["text/html"]).toBeTruthy();
  const { file } = await openPage(page, nido, "paste-to", "Start.\n", "to.md");
  await endOf(page, "Start.");
  await page.keyboard.press("Enter");
  await paste(page, copied);
  const text = await expect
    .poll(() => saved(page, file))
    .toContain("# Plan\n")
    .then(() => readFile(file, "utf8"));
  expect(text).toMatch(/^- Pack \*\*bags\*\*\n- Book \[train\]\(https:\/\/example\.com\/t\)$/mu);
  expect(text).toContain("> Said.");
  expect(text).toMatch(/^\| a +\| b +\|\n\| -+ \| -+ \|\n\| 1 +\| 2 +\|$/mu);
  // No key, ID or block marker of the other Page came with it.
  expect(text.match(/^\s+id: /gmu)).toHaveLength(1);
  expect(text).not.toContain("<!--");
  expect(await readFile(source.file, "utf8")).toBe(source.opened);
  await sameAfterReload(page);
});

test("Markdown from a plain-text editor arrives as blocks; plain lines stay as they are", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "paste-plain", "Before.\n");
  await endOf(page, "Before.");
  await page.keyboard.press("Enter");
  await paste(page, {
    "text/plain":
      "# Title\n\nSome **bold** words.\n\n- one\n- two\n\nDear all,\nsee you at 5 * 2.\n",
  });
  const text = await expect
    .poll(() => saved(page, file))
    .toContain("# Title\n")
    .then(() => readFile(file, "utf8"));
  expect(text).toContain(
    "Before.\n\n# Title\n\nSome **bold** words.\n\n- one\n- two\n\nDear all,\nsee you at 5 \\* 2.\n",
  );
  await expect(page.locator(".nido-page-content h1")).toHaveText("Title");
  await sameAfterReload(page);
});

test("a Markdown table pasted as text arrives as a table; lines without its divider stay text", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "paste-table", "Before.\n");
  await endOf(page, "Before.");
  await page.keyboard.press("Enter");
  await paste(page, { "text/plain": "| not | a table |" });
  await page.keyboard.press("Enter");
  await paste(page, { "text/plain": "| a | b |\n| -: | - |\n| 1 | 2 |\n" });
  await expect.poll(() => saved(page, file)).toMatch(/^\| +a \| b +\|$/mu);
  expect(await readFile(file, "utf8")).toMatch(
    /^Before\.\n\n\| not \| a table \|\n\n\| +a \| b +\|\n\| -+: \| -+ \|\n\| +1 \| 2 +\|$/mu,
  );
  await expect(page.locator(".nido-page-content table")).toHaveCount(1);
  await sameAfterReload(page);
});

/** A spreadsheet's copy of `cells`: its HTML table, and its text a tab between cells. */
const sheet = (cells: string[][]) => ({
  "text/html": `<meta charset="utf-8"><table><tbody>${cells
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`,
  "text/plain": cells.map((row) => row.join("\t")).join("\n"),
});

test("a range from a spreadsheet pasted on an empty line becomes a table, the cursor in its last cell @layout", async ({
  page,
  nido,
}) => {
  const { file } = await openPage(page, nido, "paste-sheet", "Costs:\n\nAfter.\n");
  await endOf(page, "Costs:");
  await page.keyboard.press("Enter");
  await paste(
    page,
    sheet([
      ["Item", "Who", "Cost"],
      ["Dinner", "Ana", "60"],
      ["Tram", "Ben", "24"],
    ]),
  );
  await expect(page.locator(".nido-page-content th")).toHaveText(["Item", "Who", "Cost"]);
  await page.keyboard.type("0");
  const text = await expect
    .poll(() => saved(page, file))
    .toMatch(/^\| Tram +\| Ben +\| 240 +\|$/mu)
    .then(() => readFile(file, "utf8"));
  expect(text).toMatch(
    /^Costs:\n\n\| Item +\| Who +\| Cost +\|\n\| -+ \| -+ \| -+ \|\n\| Dinner \| Ana +\| 60 +\|\n/mu,
  );
  expect(text).toMatch(/\|\n\nAfter\.\n$/u);
  await sameAfterReload(page);
});

test("cells pasted into a table fill it from the cursor and grow it past its edge; Undo takes it back", async ({
  page,
  nido,
}) => {
  const { file, opened } = await openPage(
    page,
    nido,
    "paste-cells",
    "| H1  | H2  |\n| --- | --- |\n| 11  | 12  |\n",
  );
  await endOf(page, "12");
  await page.keyboard.press("Home");
  await paste(
    page,
    sheet([
      ["x", "y"],
      ["z", "w"],
    ]),
  );
  await expect(page.locator(".nido-page-content th")).toHaveText(["H1", "H2", ""]);
  const text = await expect
    .poll(() => saved(page, file))
    .toMatch(/^\| +\| z +\| w +\|$/mu)
    .then(() => readFile(file, "utf8"));
  expect(text).toMatch(/^\| H1 +\| H2 +\| +\|\n\| -+ \| -+ \| -+ \|\n\| 11 +\| x +\| y +\|$/mu);
  await page.keyboard.press(`${mod}+z`);
  await expect(page.locator(".nido-page-content th")).toHaveText(["H1", "H2"]);
  await expect.poll(() => saved(page, file)).toBe(opened);
});

test("a source block or fence pasted above other blocks stays one block: the blocks below stay theirs", async ({
  page,
  nido,
}) => {
  await openPage(page, nido, "paste-fence-from", "Above.\n\n:::{math}\nx = 1\n:::\n\nUnder.\n");
  const copied = await copyAll(page);
  const below = "Below one.\n\n- item\n\n## Below head\n\nLast words.\n";
  const { file } = await openPage(page, nido, "paste-fence-to", `Start.\n\n${below}`, "to.md");
  await endOf(page, "Start.");
  await page.keyboard.press("Enter");
  await paste(page, copied);
  await expect.poll(() => saved(page, file)).toContain("x = 1");
  await paste(page, { "text/plain": ":::{figure} photo.png\nA caption.\n:::" });
  await expect.poll(() => saved(page, file)).toContain("A caption.");
  const text = await readFile(file, "utf8");
  expect(text.endsWith(below)).toBe(true);
  await sameAfterReload(page);
  await expect(page.locator(".nido-page-content h2")).toHaveText("Below head");
  await expect(page.locator(".nido-page-content li")).toHaveText("item");
  await expect(page.locator(".nido-page-content p").last()).toHaveText("Last words.");
});

test("a closed fence pasted from another Page keeps its first and closing lines, in a list and a quote too", async ({
  page,
  nido,
}) => {
  await openPage(
    page,
    nido,
    "paste-cell-from",
    ":::{code-cell} python\nprint(1)\n:::\n\n- :::{math} Euler\n  x = 1\n  :::\n\n> :::{csv-table} Fares\n> a,b\n> :::\n",
  );
  const copied = await copyAll(page);
  const { file } = await openPage(page, nido, "paste-cell-to", "Start.\n", "to.md");
  await endOf(page, "Start.");
  await page.keyboard.press("Enter");
  await paste(page, copied);
  await expect.poll(() => saved(page, file)).toContain("Fares");
  const text = await readFile(file, "utf8");
  // Every word of each fence's lines arrives, its name and argument with it.
  for (const line of [
    "{code-cell} python",
    "print(1)",
    "{math} Euler",
    "x = 1",
    "{csv-table} Fares",
    "a,b",
  ]) {
    expect(text).toContain(line);
  }
  await sameAfterReload(page);
});
