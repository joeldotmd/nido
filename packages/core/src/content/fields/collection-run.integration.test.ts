import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { DEFAULT_HIDDEN_RULES, type HiddenRules } from "../hidden-rules.js";
import type { IdMap } from "../id-map.js";
import { ContentInspectError } from "../types.js";
import { CollectionRunError, runCollectionView } from "./collection-run.js";

let nest = "";

const COLLECTION = `---
nido:
  schema: nido.page.v1
  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55
  collection:
    fields:
      status:
        type: status
        choices:
          - {name: Not started, group: to-do}
          - {name: In progress, group: in-progress}
          - {name: Done, group: done}
      due: {type: date}
    views:
      - name: This week
        layout: list
        filter:
          all:
            - {field: due, is: this-week}
            - {field: status, not-in-group: done}
        sort: [{field: due, order: ascending}]
        show: [status, due]
      - name: Board
        layout: board
        show: [due]
---
# Tasks
`;

const COPIED =
  "---\nnido:\n  schema: nido.page.v1\n  id: 0198c1f0-0000-7000-8000-000000000009\n---\n";

const FILES: Record<string, string> = {
  "Tasks/page.md": COLLECTION,
  // A one-file item, with the title it was given.
  "Tasks/fix-login.md": "---\ntitle: Fix login\nstatus: In progress\ndue: 2027-01-13\n---\nText.\n",
  // A folder item: it needed pages inside it.
  "Tasks/write-docs/page.md": "---\ntitle: Write docs\nstatus: Not started\ndue: 2027-01-15\n---\n",
  "Tasks/write-docs/outline.md": "An item's own page, not one of the Collection's.\n",
  // A file another Markdown app made: its title comes from its name.
  "Tasks/ship-it.md": "---\nstatus: Done\ndue: 2027-01-12\n---\n",
  "Tasks/no-frontmatter.md": "Just text.\n",
  "Tasks/broken.md": "---\nstatus: [unclosed\n---\n",
  // Not items: a plain file and a folder with no `page.md`.
  "Tasks/notes.txt": "not a page\n",
  "Tasks/assets/logo.svg": "<svg/>\n",
  // A page with pages inside that isn't a Collection yet.
  "Trip/page.md": "---\ntitle: Trip\n---\n",
  "Trip/flights.md": "---\nbudget: 400\nbooked: true\n---\n",
  "Trip/hotel/page.md": "---\ntitle: Hotel\nbudget: 800\narea: Alfama\n---\n",
  // A Collection whose items are a Collection, a project that's one too, and a page.
  "Shelf/page.md": COLLECTION,
  "Shelf/books/page.md": `---
nido:
  schema: nido.page.v1
  collection:
    views: [{name: Reading, layout: board}, {name: All, layout: table}]
---
`,
  "Shelf/club/page.md": `---
nido:
  schema: nido.page.v1
  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c56
  role: project
  collection:
    views: [{name: Reading, layout: board}]
---
`,
  "Shelf/note.md": "A page.\n",
  "Plain/a.md": "A page in a folder that isn't a page.\n",
  // A Collection with items the hidden-file rules hide.
  "Hidden/page.md": COLLECTION,
  "Hidden/shown.md": "---\nstatus: Done\n---\n",
  "Hidden/.dotted.md": "---\nstatus: Done\n---\n",
  "Hidden/old.draft.md": "---\nstatus: Done\n---\n",
  // A one-file item whose extension is in capitals: the listing gives its title.
  "Loud/page.md": COLLECTION,
  "Loud/UPPER.MD": "---\nstatus: Done\n---\n",
  // A calendar and a timeline.
  "Plans/page.md": `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      start: {type: date}
      due: {type: date}
    views:
      - {name: Month, layout: calendar}
      - {name: Time, layout: timeline}
---
`,
  "Plans/backward.md": "---\nstart: 2027-01-20\ndue: 2027-01-10\n---\n",
  "Plans/later.md": "---\ndue: 2027-03-01\n---\n",
  "Plans/someday.md": "---\n---\n",
  // Choices that YAML reads as numbers: 1.10 and 1.1 are one number, but two choices.
  "Releases/page.md": `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      version: {type: single-choice, choices: [{name: 1.1}, {name: 1.10}]}
    views:
      - {name: Latest, layout: list, filter: {all: [{field: version, is: 1.10}]}}
---
`,
  "Releases/first.md": "---\nversion: 1.1\n---\n",
  "Releases/tenth.md": "---\nversion: 1.10\n---\n",
  // A page copied by a file manager, with the original's ID.
  "Copies/page.md": COLLECTION,
  "Copies/a.md": COPIED,
  "Copies/a copy.md": COPIED,
  // A Collection whose own frontmatter can't be read.
  "Broken/page.md": "---\nnido: [unclosed\n---\n",
  "Broken/a.md": "---\ntitle: A\n---\n",
  // A Collection with an item longer than the frontmatter that's read.
  "Long/page.md": COLLECTION,
  "Long/big.md": `---\nstatus: Done\n---\n${"text\n".repeat(40_000)}`,
  "Long/endless.md": `---\nstatus: Done\n${"note: more\n".repeat(8_000)}---\n`,
};

beforeAll(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-collection-run-"));
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), text);
  }
});

afterAll(async () => {
  await rm(nest, { recursive: true, force: true });
});

const titles = (items: { title: string }[]) => items.map((item) => item.title);

describe("running a Collection's view", () => {
  test("its items are the pages in its folder, one-file or folder, with their fields", async () => {
    const read = await runCollectionView(nest, "Tasks", { view: "Board", today: "2027-01-14" });
    expect(read.collection?.views.map((view) => view.name)).toEqual(["This week", "Board"]);
    expect(read.view.name).toBe("Board");
    expect(titles(read.run.items)).toEqual([
      "Broken",
      "Fix login",
      "No Frontmatter",
      "Ship It",
      "Write docs",
    ]);
    const docs = read.run.items.find((item) => item.title === "Write docs");
    expect(docs).toMatchObject({
      path: "Tasks/write-docs",
      name: "write-docs",
      representation: "page-container",
    });
    expect(docs?.fields.find((field) => field.name === "status")?.value).toEqual({
      kind: "choice",
      choice: "Not started",
    });
    // A board with no `group` uses the first status field.
    // A group lists its items' paths; each item is once in the run's list.
    const titleAt = (path: string) => read.run.items.find((item) => item.path === path)?.title;
    expect(read.run.group?.groups.map((group) => [group.value, group.paths.map(titleAt)])).toEqual([
      [null, ["Broken", "No Frontmatter"]],
      ["Not started", ["Write docs"]],
      ["In progress", ["Fix login"]],
      ["Done", ["Ship It"]],
    ]);
  });

  test("an item that's a Collection has its first view's layout, but a project doesn't", async () => {
    const { run } = await runCollectionView(nest, "Shelf", { view: "Board" });
    expect(run.items.map(({ path, collectionLayout }) => [path, collectionLayout])).toEqual(
      expect.arrayContaining([
        ["Shelf/books", "board"],
        ["Shelf/club", undefined],
        ["Shelf/note.md", undefined],
      ]),
    );
  });

  test("a file whose frontmatter can't be read is an item with no fields, and an issue", async () => {
    const read = await runCollectionView(nest, "Tasks", { view: "Board", today: "2027-01-14" });
    const broken = read.run.items.find((item) => item.title === "Broken");
    expect(broken?.fields.every((field) => field.value.kind === "empty")).toBe(true);
    expect(broken?.issues).toEqual([
      {
        kind: "field",
        name: null,
        message: "The page's frontmatter can't be read, so its fields aren't either.",
      },
    ]);
  });

  test("with no view named, it runs the first, on the day given", async () => {
    const read = await runCollectionView(nest, "Tasks", { today: "2027-01-14" });
    expect(titles(read.run.items)).toEqual(["Fix login", "Write docs"]);
    const later = await runCollectionView(nest, "Tasks", { today: "2027-01-21" });
    expect(later.run.items).toEqual([]);
  });

  test("a calendar runs between the days given, and a timeline's item that ends first says so", async () => {
    const days = { first: "2027-01-01", last: "2027-01-31" };
    const month = await runCollectionView(nest, "Plans", { days });
    expect(month.run.dates).toEqual({
      fields: ["due"],
      placed: [{ path: "Plans/backward.md", first: "2027-01-10", last: "2027-01-10" }],
      undated: ["Plans/someday.md"],
    });
    expect(month.run.items.flatMap((item) => item.issues)).toEqual([]);
    const time = await runCollectionView(nest, "Plans", { view: "Time" });
    expect(time.run.dates?.undated).toEqual(["Plans/backward.md", "Plans/someday.md"]);
    expect(time.run.items.flatMap((item) => item.issues)).toEqual([
      { kind: "field", name: "due", message: "`due` is before `start`." },
    ]);
    const backward = { first: "2027-01-31", last: "2027-01-01" };
    await expect(runCollectionView(nest, "Plans", { days: backward })).rejects.toMatchObject({
      code: "invalid-option",
    });
  });

  test("a view the Collection doesn't have is an error", async () => {
    const run = runCollectionView(nest, "Tasks", { view: "Calendar", today: "2027-01-14" });
    expect(run).rejects.toBeInstanceOf(CollectionRunError);
    expect(run).rejects.toMatchObject({ code: "unknown-view" });
  });

  test("a page with pages inside that isn't a Collection runs with one table view", async () => {
    const read = await runCollectionView(nest, "Trip", { today: "2027-01-14" });
    expect(read.collection).toBeNull();
    expect(read.views).toEqual([read.view]);
    expect(read.view).toEqual({
      name: "All",
      layout: "table",
      filter: null,
      sort: [],
      group: null,
      show: ["budget", "booked", "area"],
    });
    // Before it's a Collection, a one-file page has no title, so its row shows its name.
    expect(titles(read.run.items)).toEqual(["flights.md", "Hotel"]);
    expect(read.run.items[0]?.fields.find((field) => field.name === "budget")?.value).toEqual({
      kind: "written",
      written: 400,
    });
  });

  test("an item's title is the one the listing gives", async () => {
    const read = await runCollectionView(nest, "Loud", { view: "Board", today: "2027-01-14" });
    expect(titles(read.run.items)).toEqual(["UPPER"]);
  });

  test("a day or a week's start that can't be used is an error, even when unused", async () => {
    for (const options of [
      { today: "garbage" },
      { today: "2027-02-30" },
      { today: "2027-01-14", weekStartsOn: 9 },
      { today: "2027-01-14", weekStartsOn: 1.5 },
    ]) {
      await expect(runCollectionView(nest, "Trip", options)).rejects.toMatchObject({
        code: "invalid-option",
      });
    }
  });

  test("a Collection whose frontmatter can't be read runs as a table, and says why", async () => {
    const read = await runCollectionView(nest, "Broken", { today: "2027-01-14" });
    expect(read.collection).toBeNull();
    expect(read.view.name).toBe("All");
    expect(read.issues).toEqual([
      {
        kind: "field",
        name: null,
        message: "The page's frontmatter can't be read, so its fields and views aren't either.",
      },
    ]);
    const tasks = await runCollectionView(nest, "Tasks", { today: "2027-01-14" });
    expect(tasks.issues).toEqual([]);
  });

  test("only each item's frontmatter is read, up to 64 KiB", async () => {
    const reads: string[] = [];
    const fs = {
      ...nodeFileSystem,
      readText: (path: string) => {
        reads.push(path);
        return nodeFileSystem.readText(path);
      },
    };
    const read = await runCollectionView(nest, "Long", { fs, view: "Board", today: "2027-01-14" });
    expect(reads).toEqual([]);
    const big = read.run.items.find((item) => item.name === "big.md");
    expect(big?.fields.find((field) => field.name === "status")?.value).toEqual({
      kind: "choice",
      choice: "Done",
    });
    const endless = read.run.items.find((item) => item.name === "endless.md");
    expect(endless?.fields.every((field) => field.value.kind === "empty")).toBe(true);
    expect(endless?.issues).toEqual([
      {
        kind: "field",
        name: null,
        message: "The page's frontmatter is longer than 64 KiB, so its fields aren't read.",
      },
    ]);
  });

  test("a folder that isn't a page is an error, and nothing is written", async () => {
    expect(runCollectionView(nest, "Plain", { today: "2027-01-14" })).rejects.toMatchObject({
      code: "not-a-page",
    });
    expect(
      runCollectionView(nest, "Tasks/fix-login.md", { today: "2027-01-14" }),
    ).rejects.toMatchObject({
      code: "not-a-page",
    });
    for (const [path, text] of Object.entries(FILES)) {
      expect(await readFile(join(nest, path), "utf8")).toBe(text);
    }
  });

  test("a choice spelled as a number is matched as it's spelled", async () => {
    const read = await runCollectionView(nest, "Releases", { today: "2027-01-14" });
    expect(read.issues).toEqual([]);
    expect(read.run.items.map((item) => item.name)).toEqual(["tenth.md"]);
  });

  test("the Collection's own page isn't one of its items, even with hidden items shown", async () => {
    const hidden = { ...DEFAULT_HIDDEN_RULES, showHidden: true };
    const { run } = await runCollectionView(nest, "Hidden", { view: "Board", hidden });
    expect(run.items.length).toBeGreaterThan(0);
    expect(run.items.map((item) => item.path)).not.toContain("Hidden/page.md");
  });

  test("its items are the ones the hidden-file rules show, as a listing gives them", async () => {
    const names = async (hidden?: HiddenRules) =>
      (
        await runCollectionView(nest, "Hidden", { view: "Board", today: "2027-01-14", hidden })
      ).run.items.map((item) => item.name);
    expect(await names()).toEqual(["old.draft.md", "shown.md"]);
    const rules = { ...DEFAULT_HIDDEN_RULES, hideDotfiles: false, patterns: ["**/*.draft.md"] };
    expect(await names(rules)).toEqual([".dotted.md", "shown.md"]);
  });

  test("a Collection's own page.md is refused: its folder gives the items", async () => {
    await expect(
      runCollectionView(nest, "Tasks/page.md", { today: "2027-01-14" }),
    ).rejects.toMatchObject({ code: "not-a-page" });
    const read = await runCollectionView(nest, "Tasks/", { today: "2027-01-14" });
    expect(read.run.items.length).toBeGreaterThan(0);
  });

  test("a Collection in the Nest's top folder runs, and its own page.md is still refused", async () => {
    const top = await mkdtemp(join(tmpdir(), "nido-collection-run-top-"));
    try {
      await writeFile(join(top, "page.md"), COLLECTION);
      await writeFile(join(top, "fix-login.md"), "---\nstatus: In progress\n---\n");
      await mkdir(join(top, "write-docs"));
      await writeFile(join(top, "write-docs", "page.md"), "---\nstatus: Done\n---\n");
      for (const path of [".", ""]) {
        const { collection, run } = await runCollectionView(top, path, { view: "Board" });
        expect(collection?.views.map((view) => view.name)).toEqual(["This week", "Board"]);
        expect(run.items.map((item) => item.path)).toEqual(["fix-login.md", "write-docs"]);
      }
      await expect(runCollectionView(top, "page.md")).rejects.toMatchObject({ code: "not-a-page" });
    } finally {
      await rm(top, { recursive: true, force: true });
    }
  });

  test("a copy that isn't its ID's owner comes without the ID, as a listing gives it", async () => {
    const id = "0198c1f0-0000-7000-8000-000000000009";
    const ids = async (idMap?: IdMap) => {
      const { run } = await runCollectionView(nest, "Copies", { view: "Board", idMap });
      return run.items.map((item) => [item.name, item.id]);
    };
    expect(await ids(new Map([[id, "Copies/a.md"]]))).toEqual([
      ["a.md", id],
      ["a copy.md", null],
    ]);
    // Without the map, a run can't tell which one owns it.
    expect(await ids()).toEqual([
      ["a.md", id],
      ["a copy.md", id],
    ]);
  });

  test("nothing at the path is the listing's own error, so a reader can tell it went away", async () => {
    const run = runCollectionView(nest, "Nowhere", { today: "2027-01-14" });
    await expect(run).rejects.toBeInstanceOf(ContentInspectError);
    await expect(run).rejects.toMatchObject({ code: "not-found" });
  });
});
