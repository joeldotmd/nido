import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import {
  editorScroll,
  editorScroller,
  explorerItem,
  openInExplorer,
  openSidebar,
} from "../support/workspace.js";
import { expect, test } from "../support/fixtures.js";

test("a file written on disk appears, with the scroll kept", async ({ page, nido }) => {
  // Enough files that the folder scrolls at every size.
  await mkdir(nido.at("inbox/arrivals"));
  for (let n = 1; n <= 80; n++) {
    await writeFile(nido.at(`inbox/arrivals/file-${String(n).padStart(2, "0")}.txt`), `${n}\n`);
  }
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "arrivals");
  await expect(page.getByRole("link", { name: "file-01.txt" })).toBeVisible();

  const scroll = editorScroller(page);
  await scroll.evaluate((element) => element.scrollTo({ top: 300 }));
  await expect.poll(() => editorScroll(page)).toBe(300);

  const listed = page.waitForResponse((response) =>
    response.url().includes("path=inbox%2Farrivals"),
  );
  await writeFile(nido.at("inbox/arrivals/file-00.txt"), "0\n");
  await listed;
  // Above the scroll, but drawn: only the rows far off screen are left out.
  await expect(page.getByRole("link", { name: "file-00.txt" })).toBeAttached();
  expect(await editorScroll(page)).toBe(300);

  await scroll.evaluate((element) => element.scrollTo({ top: 0 }));
  await expect(page.getByRole("link", { name: "file-00.txt" })).toBeVisible();
});

test("a folder made while the page reloads appears, though its change came before the stream", async ({
  page,
  nido,
}) => {
  await page.goto(nido.nestPath);
  await openSidebar(page);
  await expect(explorerItem(page, "inbox")).toBeVisible();

  // The Nest's change stream held back after the reload, as on a busy machine, so the folder is
  // made after the page's first read and before the API watches the Nest.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/v1\/nests\/[^/]+\/events/, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await openSidebar(page);
  await expect(explorerItem(page, "inbox")).toBeVisible();
  try {
    await mkdir(nido.at("made-on-reload"));
    release();
    await expect(explorerItem(page, "made-on-reload")).toBeVisible();
  } finally {
    release();
    await rm(nido.at("made-on-reload"), { recursive: true, force: true });
  }
});

test("an open item moved on disk is followed", async ({ page, nido }) => {
  await writeFile(nido.at("resources/moving.md"), "# Moving\n");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "moving.md");
  await expect(page).toHaveURL(/\/p\/moving-md-[0-9a-f]{32}/);
  const address = page.url();
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  const heading = page.getByRole("heading", { name: "Moving", exact: true });
  // Shown at its old path first, or there is no move to see. While the item loads, the breadcrumb
  // already shows the path this session last saw, so its text only counts once the item shows.
  await expect(heading).toBeVisible();
  await expect(breadcrumb).toContainText("resources");

  await rename(nido.at("resources/moving.md"), nido.at("areas/moving.md"));
  await expect(
    page.getByRole("dialog").filter({ hasText: "Moved from resources to areas" }),
  ).toBeVisible();
  // A toast, not a banner above the item.
  await expect(page.getByRole("main").getByText(/^Moved/)).toHaveCount(0);
  await expect(page).toHaveURL(address);
  await expect(breadcrumb).toContainText("areas");
  await expect(heading).toBeVisible();
});

test("an open Page downloads again only when its file changed", async ({ page, nido }) => {
  // A folder of its own: other journeys in this worker browse the sample folders.
  await mkdir(nido.at("inbox/refreshing"));
  const watched = nido.at("inbox/refreshing/watched.md");
  await writeFile(watched, "# Watched\n\nFirst words.\n");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "refreshing", "watched.md");
  await expect(page.getByText("First words.")).toBeVisible();
  // Opening it writes its ID into it. Every write below keeps that ID, or the Page is a new item.
  await expect.poll(() => readFile(watched, "utf8")).toMatch(/^\s+id: \S+$/m);
  const readAgain = () =>
    page.waitForResponse(
      (response) =>
        response.url().includes("/items/document?") && response.url().includes("unlessRevision="),
    );

  // Another file in the Page's folder: the read names the revision held, and gets only "unchanged".
  let read = readAgain();
  await writeFile(nido.at("inbox/refreshing/beside-watched.txt"), "Beside.\n");
  expect(await (await read).json()).toMatchObject({ unchanged: true });
  await expect(page.getByText("First words.")).toBeVisible();

  // The Page's own file: the whole document, once. Another change beside it then gets "unchanged"
  // again, so the read names the new revision, and only those two reads ran.
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/items/document?")) reads.push(request.url());
  });
  const second = (await readFile(watched, "utf8")).replace("First words.", "Second words.");
  read = readAgain();
  await writeFile(watched, second);
  expect(await (await read).json()).toMatchObject({ text: second });
  await expect(page.getByText("Second words.")).toBeVisible();
  read = readAgain();
  await writeFile(nido.at("inbox/refreshing/beside-watched.txt"), "Beside, again.\n");
  expect(await (await read).json()).toMatchObject({ unchanged: true });
  expect(reads).toHaveLength(2);
});
