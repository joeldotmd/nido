import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { configureCliColor } from "../ui/style.js";
import { DEFAULT_HIDDEN_RULES, type HiddenRules } from "@nido/core";
import { runItemsCommand } from "./items.js";

const COLLECTION = `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      status:
        type: status
        choices:
          - {name: Not started, group: to-do}
          - {name: In progress, group: in-progress}
          - {name: Done, group: done}
      due: {type: date}
      note: {type: text}
    views:
      - name: All
        layout: table
        sort: [{field: due, order: ascending}]
        show: [status, due]
      - name: Board
        layout: board
        show: [due]
      - name: Done
        layout: list
        filter:
          all:
            - {field: status, in-group: done}
        show: [status]
---
# Tasks
`;

const FILES: Record<string, string> = {
  ".nido/nest.json": "{}\n",
  "Tasks/page.md": COLLECTION,
  "Tasks/fix-login.md": "---\ntitle: Fix login\nstatus: In progress\ndue: 2027-01-13\n---\n",
  "Tasks/write-docs/page.md": "---\ntitle: Write docs\nstatus: Not started\ndue: 2027-01-15\n---\n",
  "Tasks/ship-it.md": "---\nstatus: Done\ndue: 2027-01-12\nnote: |\n  two\n  lines\n---\n",
  "Tasks/broken.md": "---\nstatus: [unclosed\n---\n",
  "Trip/page.md": "---\ntitle: Trip\n---\n",
  "Trip/flights.md": "---\nbudget: 400\n---\n",
  "Plain/a.md": "Not in a page.\n",
};

let nest = "";

beforeEach(async () => {
  configureCliColor("never");
  nest = await mkdtemp(join(tmpdir(), "nido-cli-items-"));
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), text);
  }
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

async function items(
  path: string,
  options: { view?: string } = {},
  cwd = nest,
  hidden?: HiddenRules,
) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runItemsCommand(path, options, {
    cwd,
    today: "2027-01-14",
    ...(hidden && { hidden: async () => hidden }),
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
  });
  return { ok, out, err };
}

describe("nido items", () => {
  test("lists the first view's items in its order, with the fields it shows", async () => {
    const run = await items("Tasks");
    expect(run.ok).toBe(true);
    expect(run.out).toEqual([
      "View: All (Table)",
      "Other views: Board, Done",
      "",
      "Ship It  Tasks/ship-it.md",
      "  status: Done",
      "  due: 2027-01-12",
      "Fix login  Tasks/fix-login.md",
      "  status: In progress",
      "  due: 2027-01-13",
      "Write docs  Tasks/write-docs",
      "  status: Not started",
      "  due: 2027-01-15",
      "Broken  Tasks/broken.md",
    ]);
    // What reading found wrong goes to stderr, with the item's path.
    expect(run.err).toEqual([
      "`Tasks/broken.md`: The page's frontmatter can't be read, so its fields aren't either.",
    ]);
  });

  test("lists a board by its groups, every group shown, items once each", async () => {
    const run = await items("Tasks", { view: "Board" });
    expect(run.out).toEqual([
      "View: Board (Board), grouped by status",
      "Other views: All, Done",
      "",
      "No status (1)",
      "  Broken  Tasks/broken.md",
      "Not started (1)",
      "  Write docs  Tasks/write-docs",
      "    due: 2027-01-15",
      "In progress (1)",
      "  Fix login  Tasks/fix-login.md",
      "    due: 2027-01-13",
      "Done (1)",
      "  Ship It  Tasks/ship-it.md",
      "    due: 2027-01-12",
    ]);
  });

  test("runs a view's filter, and paths are from the folder it runs in", async () => {
    const run = await items(".", { view: "Done" }, join(nest, "Tasks"));
    expect(run.out).toEqual([
      "View: Done (List)",
      "Other views: All, Board",
      "",
      "Ship It  ship-it.md",
      "  status: Done",
    ]);
  });

  test("lists a page with pages inside before it's a Collection, with every field", async () => {
    const run = await items("Trip");
    expect(run.out).toEqual([
      "View: All (Table)",
      "",
      "flights.md  Trip/flights.md",
      "  budget: 400",
    ]);
  });

  test("says so when a view keeps nothing", async () => {
    await writeFile(join(nest, "Tasks/ship-it.md"), "---\nstatus: In progress\n---\n");
    expect((await items("Tasks", { view: "Done" })).out).toEqual([
      "View: Done (List)",
      "Other views: All, Board",
      "",
      "No items.",
    ]);
  });

  test("refuses a view it doesn't have, naming its views, and what isn't a Collection", async () => {
    expect(await items("Tasks", { view: "Calendar" })).toEqual({
      ok: false,
      out: [],
      err: [
        'Unable to list the items of `Tasks`: it has no view named "Calendar". Use All, Board, or Done.',
      ],
    });
    expect(await items("Plain")).toEqual({
      ok: false,
      out: [],
      err: ["Unable to list the items of `Plain`: it isn't a page with pages inside it."],
    });
    expect((await items("Tasks/fix-login.md")).err).toEqual([
      "Unable to list the items of `Tasks/fix-login.md`: it isn't a page with pages inside it.",
    ]);
    // A Collection's own page file isn't the Collection: its folder is.
    expect((await items("Tasks/page.md")).err).toEqual([
      "Unable to list the items of `Tasks/page.md`: it isn't a page with pages inside it.",
    ]);
    expect((await items("missing")).err).toEqual([
      "Unable to list the items of `missing`: it doesn't exist.",
    ]);
  });

  test("keeps a warning on one line, with no control characters", async () => {
    await writeFile(join(nest, "Tasks/ship-it.md"), '---\nstatus: "Par\\e[31mked\\nnext"\n---\n');
    const warned = (await items("Tasks")).err.filter((line) => line.includes("ship-it"));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("Par [31mked next");
    expect(warned[0]).not.toMatch(/[\u0000-\u001f]/);
  });

  test("leaves out the items the hidden-file settings hide", async () => {
    await writeFile(join(nest, "Tasks/.dotted.md"), "---\ntitle: Dotted\nstatus: Done\n---\n");
    await writeFile(join(nest, "Tasks/old.draft.md"), "---\ntitle: Old\nstatus: Done\n---\n");
    const titles = async (hidden?: HiddenRules) =>
      (await items("Tasks", { view: "Done" }, nest, hidden)).out.filter((line) =>
        line.includes("  Tasks/"),
      );
    expect(await titles()).toEqual(["Old  Tasks/old.draft.md", "Ship It  Tasks/ship-it.md"]);
    const rules = { ...DEFAULT_HIDDEN_RULES, hideDotfiles: false, patterns: ["**/*.draft.md"] };
    expect(await titles(rules)).toEqual(["Dotted  Tasks/.dotted.md", "Ship It  Tasks/ship-it.md"]);
  });

  test("warns about a part of a view it can't use, and still lists the items", async () => {
    await writeFile(
      join(nest, "Tasks/page.md"),
      COLLECTION.replace("{field: status, in-group: done}", "{field: deadline, is: this-week}"),
    );
    const run = await items("Tasks", { view: "Done" });
    expect(run.ok).toBe(true);
    expect(run.err).toEqual([
      "The view Done filters on `deadline`, which the Collection doesn't have.",
      "`Tasks/broken.md`: The page's frontmatter can't be read, so its fields aren't either.",
    ]);
  });

  test("says why a view that's there can't be used", async () => {
    await writeFile(
      join(nest, "Tasks/page.md"),
      COLLECTION.replace("layout: board", "layout: kanban"),
    );
    const problem =
      "The view Board has the layout `kanban`, which isn't `list`, `table`, `board`, `calendar`, `timeline`, or `gallery`.";
    expect(await items("Tasks", { view: "Board" })).toEqual({
      ok: false,
      out: [],
      err: [
        'Unable to list the items of `Tasks`: it has no view named "Board". Use All or Done.',
        problem,
      ],
    });
    // Another view's run says it too, so a view that's missing from the list isn't a surprise.
    expect((await items("Tasks")).err).toContain(problem);
    // A name nothing has gets no such line.
    expect((await items("Tasks", { view: "Calendar" })).err).toHaveLength(1);
  });

  test("says the page can't be read when a view is asked for", async () => {
    await writeFile(join(nest, "Tasks/page.md"), "---\nnido: [unclosed\n---\n");
    const { ok, err } = await items("Tasks", { view: "Board" });
    expect(ok).toBe(false);
    expect(err).toEqual([
      'Unable to list the items of `Tasks`: it has no view named "Board". Use All.',
      "The page's frontmatter can't be read, so its fields and views aren't either.",
    ]);
  });

  test("warns about a board with no field to group by", async () => {
    await writeFile(
      join(nest, "Trip/page.md"),
      "---\nnido:\n  schema: nido.page.v1\n  collection:\n    views:\n      - {name: Board, layout: board}\n---\n",
    );
    const run = await items("Trip");
    expect(run.ok).toBe(true);
    expect(run.err).toEqual(["This board needs a status or single-choice field to group items."]);
  });

  const DUE = "      due: {type: date}\n";
  test.each([
    ["calendar", "Calendar", "a date field", ["", DUE]],
    [
      "timeline",
      "Timeline",
      "a date range field, or date fields named Start and Due,",
      [DUE, `      start: {type: date}\n${DUE}`],
    ],
  ])(
    "lists a %s, and warns when it lacks the dates it needs",
    async (layout, name, needs, fields) => {
      const page = (written = "") =>
        `---\nnido:\n  schema: nido.page.v1\n  collection:\n    fields:\n${written}    views:\n      - {name: Plan, layout: ${layout}, show: []}\n---\n`;
      const [lacks, enough] = fields;
      await writeFile(join(nest, "Trip/page.md"), page(lacks));
      expect(await items("Trip")).toEqual({
        ok: true,
        out: [`View: Plan (${name})`, "", "Flights  Trip/flights.md"],
        err: [`This ${layout} needs ${needs} to place items.`],
      });
      await writeFile(join(nest, "Trip/page.md"), page(enough));
      expect((await items("Trip")).err).toEqual([]);
    },
  );

  test("names a gallery's layout", async () => {
    await writeFile(
      join(nest, "Trip/page.md"),
      "---\nnido:\n  schema: nido.page.v1\n  collection:\n    views:\n      - {name: Cards, layout: gallery, show: []}\n---\n",
    );
    expect(await items("Trip")).toEqual({
      ok: true,
      out: ["View: Cards (Gallery)", "", "Flights  Trip/flights.md"],
      err: [],
    });
  });

  test("prints fields in the view's order", async () => {
    await writeFile(
      join(nest, "Tasks/page.md"),
      COLLECTION.replace("show: [status, due]", "show: [due, status]"),
    );
    expect((await items("Tasks")).out.slice(3, 6)).toEqual([
      "Ship It  Tasks/ship-it.md",
      "  due: 2027-01-12",
      "  status: Done",
    ]);
  });

  test("keeps control characters out of titles, and field, view and group names", async () => {
    const odd = "\\e[31mOdd";
    await writeFile(
      join(nest, "Tasks/page.md"),
      `---
nido:
  schema: nido.page.v1
  collection:
    fields:
      "f${odd}":
        type: single-choice
        choices: ["c${odd}"]
    views:
      - {name: "v${odd}", layout: board, group: "f${odd}", show: ["f${odd}"]}
      - {name: "w${odd}", layout: list}
---
`,
    );
    const item = `---\ntitle: "t${odd}"\n"f${odd}": "c${odd}"\n---\n`;
    await writeFile(join(nest, "Tasks/ship-it.md"), item);
    const { out } = await items("Tasks");
    const text = out.join("\n");
    for (const name of ["t", "f", "c", "v", "w"]) expect(text).toContain(`${name} [31mOdd`);
    expect(text).not.toContain("\u001b");
  });

  test("lists the groups a board hides", async () => {
    const hides = COLLECTION.replace(
      "layout: board\n",
      "layout: board\n        hidden-groups: [Done, null]\n",
    );
    await writeFile(join(nest, "Tasks/page.md"), hides);
    const { out } = await items("Tasks", { view: "Board" });
    expect(out).toContain("No status (1)");
    expect(out).toContain("Done (1)");
  });

  test("says which path is the current folder", async () => {
    const inside = join(nest, "Tasks/write-docs");
    await writeFile(join(inside, "page.md"), "---\ntitle: Write docs\nstatus: Later\n---\n");
    const run = await items("..", {}, inside);
    expect(run.out).toContain("Write docs  . (Current path)");
    expect(run.err.filter((line) => line.startsWith("`.` (Current path): "))).toHaveLength(1);
    expect((await items(".", {}, join(nest, "Plain"))).err).toEqual([
      "Unable to list the items of `.` (Current path): it isn't a page with pages inside it.",
    ]);
  });

  test("shows a path in a message in the path style, and a listed one plain", async () => {
    configureCliColor("always");
    const run = await items("Tasks");
    expect(run.out).toContain("Broken  Tasks/broken.md");
    // The line's own color starts again after the path.
    expect(run.err[0]).toStartWith("\u001b[33m`\u001b[36mTasks/broken.md\u001b[33m`: ");
    expect((await items("Plain")).err[0]).toStartWith(
      "\u001b[31mUnable to list the items of `\u001b[36mPlain\u001b[31m`: ",
    );
  });

  test("writes nothing", async () => {
    await items("Tasks", { view: "Board" });
    for (const [path, text] of Object.entries(FILES)) {
      expect(await readFile(join(nest, path), "utf8")).toBe(text);
    }
  });
});
