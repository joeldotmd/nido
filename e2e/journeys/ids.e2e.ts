import { readFile, stat } from "node:fs/promises";
import { compactId } from "@nido/core/addresses";
import { openInExplorer } from "../support/workspace.js";
import { fileStates } from "../support/file-states.js";
import { expect, test } from "../support/fixtures.js";

const ADDRESS_ID = /-([0-9a-f]{32})(?:\?|$)/;

test("opening a standalone Markdown file writes its ID into it, and nothing else", async ({
  page,
  nido,
}) => {
  const skipped = (path: string) => path.startsWith(".nido/") || path === "inbox/quick-note.md";
  const before = await fileStates(nido.personal.path, skipped);
  await page.goto(nido.nestPath);
  await openInExplorer(page, "inbox", "quick-note.md");
  await expect(page).toHaveURL(/\/p\/quick-note-md-[0-9a-f]{32}/);

  const id = ADDRESS_ID.exec(page.url())?.[1];
  const text = await readFile(nido.at("inbox/quick-note.md"), "utf8");
  expect(compactId(/^\s+id: (\S+)$/m.exec(text)?.[1] ?? "")).toBe(id);
  expect(text).toMatch(/^---\n[\s\S]*\n---\nA note without frontmatter\.\n$/);
  expect(await fileStates(nido.personal.path, skipped)).toEqual(before);
});

test("opening the repository's README keeps its ID in a record", async ({ page, nido }) => {
  const readme = nido.at("code/app/README.md");
  const [text, { mtimeMs }] = [await readFile(readme, "utf8"), await stat(readme)];
  const before = await fileStates(nido.at(".nido"));
  await page.goto(nido.nestPath);
  await openInExplorer(page, "code", "app", "README.md");
  await expect(page).toHaveURL(/\/p\/README-md-[0-9a-f]{32}/);

  expect(await readFile(readme, "utf8")).toBe(text);
  expect((await stat(readme)).mtimeMs).toBe(mtimeMs);
  // Only the records (`content/<id>.json`): `records-version` beside them is new too when this is
  // the Nest's first record, which depends on the journeys that ran before on this worker.
  const added = [...(await fileStates(nido.at(".nido"))).keys()].filter(
    (path) => /^content\/[^/]+\.json$/.test(path) && !before.has(path),
  );
  expect(added).toHaveLength(1);
  expect(await readFile(nido.at(".nido", added[0]!), "utf8")).toContain('"code/app/README.md"');
});

test("opening a copied Page gives the copy its own ID", async ({ page, nido }) => {
  const tourId = nido.personal.pageIds["resources/syntax-tour"]!;
  const tour = await readFile(nido.at("resources/syntax-tour/page.md"), "utf8");
  await page.goto(nido.nestPath);
  await openInExplorer(page, "resources", "syntax-tour-copy");
  await expect(page).toHaveURL(/\/p\/syntax-tour-copy-[0-9a-f]{32}/);

  const id = ADDRESS_ID.exec(page.url())?.[1];
  expect(id).not.toBe(compactId(tourId));
  const copy = await readFile(nido.at("resources/syntax-tour-copy/page.md"), "utf8");
  expect(compactId(/^\s+id: (\S+)$/m.exec(copy)?.[1] ?? "")).toBe(id);
  expect(await readFile(nido.at("resources/syntax-tour/page.md"), "utf8")).toBe(tour);
});
