import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "../utils/frontmatter.js";
import {
  changeCollection,
  itemsChangedBy,
  type CollectionViewInput,
  type CollectionChange,
  type CollectionChangeOptions,
  type CollectionChangeOutcome,
  type CollectionChangeRefusal,
  type CollectionChangeRequest,
  type ViewSettings,
} from "./collection-settings.js";
import { readCollection } from "./fields/collection.js";
import type { CollectionView, ViewLayout } from "./fields/collection-views.js";
import type { FieldIssue } from "./fields/field-definitions.js";
import type { PageFieldChange } from "./page-own-fields.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-collection-settings-"));
  // A Nest, so a view's rename or removal can look for the blocks that list it.
  await mkdir(join(nest, ".nido"));
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const VIEW_LINES = {
  thisWeek: [
    "      - name: This week",
    "        layout: list",
    "        filter:",
    "          all:",
    "            - {field: due, is: this-week}",
    "            - {field: status, not-in-group: done}",
    "        # soonest first",
    "        sort: [{field: due, order: ascending}]",
    "        show: [status, priority, due]",
  ],
  board: [
    "      - name: Board",
    "        layout: board",
    "        group: status",
    "        show: [priority, due]",
  ],
  all: [
    "      - name: All",
    "        layout: table",
    "        sort: [{field: due, order: ascending}]",
    "        show: [status, priority, tags, due]",
  ],
};

const TASKS = [
  "---",
  "title: Tasks",
  "nido:",
  "  schema: nido.page.v1",
  "  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55",
  "  collection:",
  "    fields:",
  "      status:",
  "        type: status",
  "        choices:",
  "          - {name: Not started, group: to-do}",
  "          - {name: In progress, group: in-progress, color: blue}",
  "          - {name: Done, group: done, color: green}",
  "      priority: {type: single-choice, choices: [{name: Low}, {name: High}]}",
  "      tags: {type: multi-choice, choices: [{name: login}, {name: web}]}",
  "      due: {type: date} # the day it's due",
  "    views:",
  ...VIEW_LINES.thisWeek,
  ...VIEW_LINES.board,
  ...VIEW_LINES.all,
  "---",
  "The team's tasks.",
  "",
].join("\n");

const FIX_LOGIN = [
  "---",
  "title: Fix login",
  "status: In progress # started Monday",
  "priority: High",
  "tags: [login, web]",
  "due: 2027-01-15",
  "---",
  "Body.",
  "",
].join("\n");

const GATE = [
  "---",
  "title: Fix the gate",
  "status: Done",
  "nido:",
  "  schema: nido.page.v1",
  "  id: 0194f1a2-7c3e-7d40-9b1a-5e2c8f6a1d03",
  "  fields:",
  "    status: {type: text}",
  "---",
  "",
].join("\n");

const NO_STATUS = ["---", "title: Plan the week", "priority: Low", "---", ""].join("\n");

const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex");

async function write(path: string, text: string) {
  await mkdir(join(nest, path, ".."), { recursive: true });
  await writeFile(join(nest, path), text);
  return revisionOf(text);
}

const read = (path: string) => readFile(join(nest, path), "utf8");

async function writeTasks() {
  await write("Tasks/page.md", TASKS);
  await write("Tasks/fix-login.md", FIX_LOGIN);
  await write("Tasks/gate/page.md", GATE);
  await write("Tasks/plan-the-week.md", NO_STATUS);
}

/** Apply the change to the current revision unless the test supplies another one. */
async function change(
  made: CollectionChange,
  path = "Tasks",
  extra: Partial<CollectionChangeRequest> = {},
) {
  const revision = revisionOf(await read(join(path, "page.md")));
  return changeCollection(nest, path, { revision, change: made, ...extra });
}

/** Replace the first occurrence of `from`. Fail the test if it's missing. */
function replaced(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, to);
}

const lines = (each: string[]) => each.map((line) => `${line}\n`).join("");

/** Read the Collection from the supplied page text. */
function collectionOf(text: string) {
  const { data, matter } = parseFrontmatter(text);
  return readCollection({ data, matter });
}

/** Build the expected save result from the updated text. */
function saved(
  text: string,
  extra: Partial<Extract<CollectionChangeOutcome, { status: "saved" }>> = {},
): CollectionChangeOutcome {
  return {
    status: "saved",
    text,
    revision: revisionOf(text),
    issues: [],
    view: null,
    skipped: [],
    blocks: null,
    ...extra,
  };
}

describe("a view", () => {
  test("is added at the end, every other line kept, and a taken name gets (2), then (3)", async () => {
    await writeTasks();
    const view: CollectionViewInput = {
      name: "Board",
      layout: "board",
      group: "status",
      show: ["due"],
    };
    const outcome = await change({ kind: "add-view", view });
    const after = replaced(
      TASKS,
      lines(VIEW_LINES.all),
      lines([
        ...VIEW_LINES.all,
        "      - name: Board (2)",
        "        layout: board",
        "        group: status",
        "        show: [due]",
      ]),
    );
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after, { view: "Board (2)" }));
    expect(await change({ kind: "add-view", view })).toMatchObject({ view: "Board (3)" });
  });

  test("is written with its filter, sort and shown fields, and only what it has", async () => {
    await writeTasks();
    await change({
      kind: "add-view",
      view: {
        name: "  Soon  ",
        layout: "list",
        filter: {
          match: "all",
          parts: [
            { field: "due", op: "is", value: "overdue" },
            { match: "any", parts: [{ field: "tags", op: "has", value: "web" }] },
          ],
        },
        sort: [{ field: "due", order: "descending" }],
        group: "status",
        hiddenGroups: ["Done"],
        show: [],
        checkbox: true,
      },
    });
    expect(await read("Tasks/page.md")).toContain(
      lines([
        "      - name: Soon",
        "        layout: list",
        "        group: status",
        "        hidden-groups: [Done]",
        "        filter: {all: [{field: due, is: overdue}, {any: [{field: tags, has: web}]}]}",
        "        sort: [{field: due, order: descending}]",
        "        checkbox: true",
      ]),
    );
    await change({
      kind: "add-view",
      view: { name: "Later", layout: "list", hiddenGroups: [], checkbox: false },
    });
    expect(await read("Tasks/page.md")).toContain(
      lines(["      - name: Later", "        layout: list", "---"]),
    );
  });

  test("is renamed in its line alone, and a rename to a taken or bad name is refused", async () => {
    await writeTasks();
    const outcome = await change({ kind: "rename-view", name: "Board", to: "Columns" });
    const after = replaced(TASKS, "      - name: Board\n", "      - name: Columns\n");
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after, { blocks: { rename: "Board", to: "Columns" } }));
    const refusals: [CollectionChange, CollectionChangeRefusal][] = [
      [{ kind: "rename-view", name: "Columns", to: "All" }, "name-taken"],
      [{ kind: "rename-view", name: "Columns", to: "A, B" }, "bad-name"],
      [{ kind: "rename-view", name: "Columns", to: "  " }, "bad-name"],
      [{ kind: "rename-view", name: "Board", to: "Cards" }, "no-such-view"],
    ];
    for (const [made, reason] of refusals) {
      expect(await change(made)).toEqual({ status: "refused", reason });
    }
    expect(await read("Tasks/page.md")).toBe(after);
  });

  test("is renamed with a setting it can't use, which the answer still names", async () => {
    await writeTasks();
    await change({ kind: "field", change: { kind: "type", name: "status", type: "text" } });
    const message = "groups by `status`, which isn't a status or single choice field.";
    expect(await change({ kind: "rename-view", name: "Board", to: "Columns" })).toMatchObject({
      status: "saved",
      issues: [{ kind: "view", name: "Columns", message: `The view Columns ${message}` }],
    });
    // The existing grouping issue doesn't prevent a valid change to the visible fields.
    const settings = { show: ["priority"] };
    expect(await change({ kind: "view", name: "Columns", settings })).toMatchObject({
      status: "saved",
      issues: [{ name: "Columns" }],
    });
    expect(
      await change({ kind: "view", name: "Columns", settings: { show: ["owner"] } }),
    ).toMatchObject({ status: "refused", reason: "bad-view", issues: [{ name: "Columns" }] });
  });

  test("isn't added with a bad name or a setting it can't use", async () => {
    await writeTasks();
    expect(await change({ kind: "add-view", view: { name: "A, B", layout: "list" } })).toEqual({
      status: "refused",
      reason: "bad-name",
    });
    expect(
      await change({ kind: "add-view", view: { name: "New", layout: "list", show: ["owner"] } }),
    ).toMatchObject({ status: "refused", reason: "bad-view", issues: [{ name: "New" }] });
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("is found by its name without the spaces around it, the first that can be read", async () => {
    const twice = TASKS.replace(
      "- name: Board\n",
      '- {name: Board, layout: grid}\n      - name: " Board "\n',
    );
    await write("Tasks/page.md", twice);
    await change({ kind: "view", name: "Board", settings: { layout: "table" } });
    expect(await read("Tasks/page.md")).toBe(replaced(twice, "layout: board", "layout: table"));
  });

  test("keeps its text when it's given the name or settings it has", async () => {
    const spaced = TASKS.replace("show: [priority, due]", "show: [ priority, due ]");
    await write("Tasks/page.md", spaced);
    expect(await change({ kind: "rename-view", name: "Board", to: "Board" })).toMatchObject({
      status: "saved",
    });
    await change({ kind: "view", name: "Board", settings: { show: ["priority", "due"] } });
    expect(await read("Tasks/page.md")).toBe(spaced);
    await change({ kind: "view", name: "All", settings: { sort: [] } });
    expect(collectionOf(await read("Tasks/page.md"))?.issues).toEqual([]);
    expect(await read("Tasks/page.md")).toContain("        layout: table\n        show: [status");
  });

  test("is removed with its lines", async () => {
    await writeTasks();
    const outcome = await change({ kind: "remove-view", name: "Board" });
    const after = replaced(TASKS, lines(VIEW_LINES.board), "");
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after, { blocks: { remove: "Board" } }));
    expect(await change({ kind: "remove-view", name: "Board" })).toEqual({
      status: "refused",
      reason: "no-such-view",
    });
  });

  test("order is changed, each view with its lines and comments", async () => {
    await writeTasks();
    const outcome = await change({ kind: "order-views", names: ["All", "This week", "Board"] });
    const after = replaced(
      TASKS,
      lines([...VIEW_LINES.thisWeek, ...VIEW_LINES.board, ...VIEW_LINES.all]),
      lines([...VIEW_LINES.all, ...VIEW_LINES.thisWeek, ...VIEW_LINES.board]),
    );
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after));
    for (const names of [
      ["All", "Board"],
      ["All", "All", "Board"],
      ["All", "This week", "Cards"],
    ]) {
      expect(await change({ kind: "order-views", names })).toEqual({
        status: "refused",
        reason: "view-order",
      });
    }
  });

  test("a view nobody can read keeps its place when the others are ordered", async () => {
    const unread = TASKS.replace(
      lines(VIEW_LINES.board),
      lines(["      - name: Later", ...VIEW_LINES.board]),
    );
    await write("Tasks/page.md", unread);
    await change({ kind: "order-views", names: ["All", "Board", "This week"] });
    const names = [...(await read("Tasks/page.md")).matchAll(/- name: (.+)/gu)].map(
      (found) => found[1],
    );
    expect(names).toEqual(["All", "Later", "Board", "This week"]);
  });
});

describe("changing one view", () => {
  const changes: {
    settings: Extract<CollectionChange, { kind: "view" }>["settings"];
    from: string[];
    to: string[];
  }[] = [
    {
      settings: { layout: "table" },
      from: ["        layout: board"],
      to: ["        layout: table"],
    },
    {
      settings: { group: "priority", show: ["due", "status"] },
      from: ["        group: status", "        show: [priority, due]"],
      to: ["        group: priority", "        show: [due, status]"],
    },
    {
      settings: {
        filter: { match: "all", parts: [{ field: "status", op: "in-group", value: "done" }] },
      },
      from: ["        show: [priority, due]"],
      to: [
        "        show: [priority, due]",
        "        filter: {all: [{field: status, in-group: done}]}",
      ],
    },
    {
      settings: { sort: [{ field: "priority", order: "descending" }], group: null },
      from: ["        group: status", "        show: [priority, due]"],
      to: ["        show: [priority, due]", "        sort: [{field: priority, order: descending}]"],
    },
    {
      settings: { checkbox: true },
      from: ["        show: [priority, due]"],
      to: ["        show: [priority, due]", "        checkbox: true"],
    },
    {
      settings: { hiddenGroups: ["Done", "Waiting", "1.10", null] },
      from: ["        show: [priority, due]"],
      to: ["        show: [priority, due]", "        hidden-groups: [Done, Waiting, '1.10', null]"],
    },
  ];

  for (const { settings, from, to } of changes) {
    test(`never changes the fields or another view: ${Object.keys(settings).join(", ")}`, async () => {
      await writeTasks();
      const before = collectionOf(TASKS);
      const outcome = await change({ kind: "view", name: "Board", settings });
      const text = await read("Tasks/page.md");
      // Everything before and after the edited view should match the original text.
      const boardFrom = TASKS.indexOf(lines(VIEW_LINES.board));
      const boardTo = boardFrom + lines(VIEW_LINES.board).length;
      const tail = TASKS.slice(boardTo);
      expect(text.startsWith(TASKS.slice(0, boardFrom))).toBe(true);
      expect(text.endsWith(tail)).toBe(true);
      const after = collectionOf(text);
      expect(after?.fields).toEqual(before!.fields);
      expect(after?.views.filter((view) => view.name !== "Board")).toEqual(
        before!.views.filter((view) => view.name !== "Board"),
      );
      expect(text.slice(boardFrom, text.length - tail.length)).toBe(
        lines(VIEW_LINES.board).replace(lines(from), lines(to)),
      );
      expect(outcome).toEqual(saved(text));
    });
  }

  test("filters and sorts by the page's title, which a field named Title doesn't touch", async () => {
    await write(
      "Tasks/page.md",
      TASKS.replace("      due: {", "      Title: {type: text}\n      due: {"),
    );
    const settings: Pick<CollectionView, "filter" | "sort"> = {
      filter: {
        match: "all",
        parts: [
          { field: "title", op: "is-not", value: "Draft" },
          { field: "Title", op: "is", value: "Dr" },
        ],
      },
      sort: [
        { field: "title", order: "descending" },
        { field: "Title", order: "ascending" },
      ],
    };
    expect(await change({ kind: "view", name: "Board", settings })).toMatchObject({
      status: "saved",
      issues: [],
    });
    const board = async () => {
      const view = collectionOf(await read("Tasks/page.md"))?.views.find(
        (each) => each.name === "Board",
      );
      return { filter: view?.filter, sort: view?.sort };
    };
    expect(await board()).toEqual(settings);

    // Renaming or removing `Title` must leave the filter and sort on `title` unchanged.
    await change({ kind: "field", change: { kind: "rename", name: "Title", to: "Prefix" } });
    expect(await board()).toEqual({
      filter: {
        match: "all",
        parts: [
          { field: "title", op: "is-not", value: "Draft" },
          { field: "Prefix", op: "is", value: "Dr" },
        ],
      },
      sort: [
        { field: "title", order: "descending" },
        { field: "Prefix", order: "ascending" },
      ],
    });
    await change({ kind: "field", change: { kind: "remove", name: "Prefix" } });
    expect(await board()).toEqual({
      filter: { match: "all", parts: [{ field: "title", op: "is-not", value: "Draft" }] },
      sort: [{ field: "title", order: "descending" }],
    });

    // Neither adding nor renaming a field can give it the reserved name `title`.
    for (const refused of [
      { kind: "add", name: "title", type: "text" },
      { kind: "rename", name: "due", to: "title" },
    ] as const) {
      expect(await change({ kind: "field", change: refused })).toEqual({
        status: "refused",
        reason: "not-a-field",
      });
    }
  });

  test("takes the checkbox out when it's off, and keeps it through another layout", async () => {
    const on = TASKS.replace("layout: list", "layout: list\n        checkbox: true # for Done");
    const set = async (from: string, settings: ViewSettings) => {
      await write("Tasks/page.md", from);
      await change({ kind: "view", name: "This week", settings });
      return read("Tasks/page.md");
    };
    expect(await set(on, { layout: "table" })).toBe(on.replace("layout: list", "layout: table"));
    expect(await set(on, { checkbox: true })).toBe(on);
    expect(await set(on, { checkbox: false })).toBe(TASKS);
    expect(await set(TASKS, { checkbox: false })).toBe(TASKS);
    // Turning the checkbox off also removes an invalid setting.
    expect(await set(on.replace("true #", "maybe #"), { checkbox: false })).toBe(TASKS);
  });

  test("turns a gallery's pictures off, and takes the setting out when they're on", async () => {
    const off = TASKS.replace("layout: list", "layout: list\n        picture: false # smaller");
    const set = async (from: string, settings: ViewSettings) => {
      await write("Tasks/page.md", from);
      await change({ kind: "view", name: "This week", settings });
      return read("Tasks/page.md");
    };
    expect(await set(off, { layout: "gallery" })).toBe(
      off.replace("layout: list", "layout: gallery"),
    );
    expect(await set(off, { picture: false })).toBe(off);
    expect(await set(off, { picture: true })).toBe(TASKS);
    expect(await set(TASKS, { picture: true })).toBe(TASKS);
    expect(collectionOf(await set(TASKS, { picture: false }))?.views[0]?.picture).toBe(false);
  });

  describe("that places items by date", () => {
    const DATED = replaced(
      TASKS,
      "      due: {type: date}",
      "      start: {type: date}\n      due: {type: date}",
    );
    const SET =
      "        date: due # the calendar's\n        dates: [start, due] # the timeline's\n";
    const withDates = (text: string, set = SET) =>
      text.replace("        layout: board\n", `        layout: board\n${set}`);
    const LAYOUTS: ViewLayout[] = ["calendar", "timeline", "table"];
    const made = async (from: string, asked: CollectionChange) => {
      await write("Tasks/page.md", from);
      const outcome = await change(asked);
      return { outcome, text: await read("Tasks/page.md") };
    };
    const set = (from: string, settings: ViewSettings) =>
      made(from, { kind: "view", name: "Board", settings });

    test("keeps `date` and `dates` through each layout", async () => {
      for (const layout of LAYOUTS) {
        const { text } = await set(withDates(DATED), { layout });
        expect(text).toBe(withDates(DATED).replace("layout: board", `layout: ${layout}`));
      }
    });

    test("sets them, and takes them out", async () => {
      const { text } = await set(DATED, {
        layout: "calendar",
        date: "start",
        dates: ["start", "due"],
      });
      expect(collectionOf(text)?.views[1]).toMatchObject({
        layout: "calendar",
        date: "start",
        dates: ["start", "due"],
      });
      expect((await set(withDates(DATED), { date: null, dates: [] })).text).toBe(DATED);
    });

    test("is added with them", async () => {
      const { text } = await made(DATED, {
        kind: "add-view",
        view: { name: "Plan", layout: "timeline", dates: ["start", "due"] },
      });
      expect(text).toContain("dates: [start, due]");
      expect(collectionOf(text)?.views.at(-1)?.dates).toEqual(["start", "due"]);
    });

    test("refuses a field that can't place items, and writes nothing", async () => {
      for (const settings of [
        { date: "status" },
        { dates: ["due"] },
        { dates: ["start", "gone"] },
      ]) {
        const { outcome, text } = await set(DATED, settings);
        expect(outcome).toMatchObject({ status: "refused", reason: "bad-view" });
        expect(text).toBe(DATED);
      }
    });

    test("follows a field that is renamed", async () => {
      const { text } = await made(withDates(DATED), {
        kind: "field",
        change: { kind: "rename", name: "due", to: "deadline" },
      });
      const view = collectionOf(text)?.views[1];
      expect([view?.date, view?.dates]).toEqual(["deadline", ["start", "deadline"]]);
      expect(text).toContain("# the calendar's");
    });

    test("loses `dates` with either field, and `date` only with its own", async () => {
      const without = async (name: string) => {
        const { text } = await made(withDates(DATED), {
          kind: "field",
          change: { kind: "remove", name },
        });
        const view = collectionOf(text)?.views[1];
        expect(collectionOf(text)?.issues).toEqual([]);
        return [view?.date, view?.dates];
      };
      expect(await without("start")).toEqual(["due", undefined]);
      expect(await without("due")).toEqual([undefined, undefined]);
    });
  });

  describe("that hides groups", () => {
    const HIDDEN = "        hidden-groups: [Done, null] # not now\n";
    const board = (group: string) =>
      TASKS.replace(
        "        group: status\n",
        `${group === "" ? "" : `        ${group}\n`}${HIDDEN}`,
      );
    const set = async (from: string, settings: ViewSettings) => {
      await write("Tasks/page.md", from);
      const outcome = await change({ kind: "view", name: "Board", settings });
      expect(outcome.status).toBe("saved");
      return read("Tasks/page.md");
    };

    test("takes the setting out when none is hidden", async () => {
      const on = board("group: status");
      expect(await set(on, { hiddenGroups: [] })).toBe(TASKS);
      expect(await set(TASKS, { hiddenGroups: [] })).toBe(TASKS);
      expect(await set(on, { hiddenGroups: ["Done", null] })).toBe(on);
      expect(await set(on, { hiddenGroups: ["", "Done", "Done", null] })).toBe(
        on.replace("[Done, null]", "[null, Done]"),
      );
    });

    test("takes them out when it's grouped by another field, and only then", async () => {
      const on = board("group: status");
      const byPriority = TASKS.replace("        group: status\n", "        group: priority\n");
      expect(await set(on, { group: "priority" })).toBe(byPriority);
      expect(await set(on, { group: "priority", hiddenGroups: ["Low"] })).toBe(
        on.replace("group: status", "group: priority").replace("[Done, null]", "[Low]"),
      );
      expect(await set(on, { group: "status" })).toBe(on);
      for (const layout of ["list", "table"] satisfies ViewSettings["layout"][]) {
        expect(await set(on, { layout })).toBe(on.replace("layout: board", `layout: ${layout}`));
      }
      // A board with no `group` is grouped by the first status field.
      const none = board("");
      expect(await set(on, { group: null })).toBe(none);
      expect(collectionOf(await set(none, { group: "status" }))?.views[1]).toMatchObject({
        group: "status",
        hiddenGroups: ["Done", null],
      });
      expect(collectionOf(await set(none, { group: "priority" }))?.views[1]).not.toHaveProperty(
        "hiddenGroups",
      );
      expect(
        collectionOf(await set(board("group: priority"), { group: null }))?.views[1],
      ).not.toHaveProperty("hiddenGroups");
    });

    test("loses them with the field it's grouped by, and keeps them through a rename", async () => {
      const made = async (from: string, made: PageFieldChange) => {
        await write("Tasks/page.md", from);
        expect((await change({ kind: "field", change: made })).status).toBe("saved");
        return collectionOf(await read("Tasks/page.md"))?.views[1];
      };
      for (const from of [board("group: status"), board("")]) {
        expect(await made(from, { kind: "remove", name: "status" })).not.toHaveProperty(
          "hiddenGroups",
        );
        for (const other of [
          { kind: "rename", name: "status", to: "stage" },
          { kind: "remove", name: "priority" },
        ] satisfies PageFieldChange[]) {
          expect(await made(from, other)).toMatchObject({ hiddenGroups: ["Done", null] });
        }
      }
    });

    describe("on a board grouped by the first single choice field, as there's no status", () => {
      const STATUS = TASKS.slice(
        TASKS.indexOf("      status:\n"),
        TASKS.indexOf("      priority:"),
      );
      const SIZE = "      size: {type: single-choice, choices: [{name: Low}, {name: Huge}]}\n";
      const noStatus = (from: string) =>
        from.replace(STATUS, "").replace("      tags:", `${SIZE}      tags:`);
      const none = noStatus(board(""));
      const explicit = noStatus(board("group: priority"));

      test("keeps them when that field is set or no longer set, and not for another", async () => {
        expect(await set(none, { group: "priority" })).toContain(HIDDEN);
        expect(await set(explicit, { group: null })).toBe(none);
        expect(await set(none, { group: "size" })).not.toContain("hidden-groups");
      });

      test("loses them when a change to the fields groups it by another", async () => {
        const made = async (from: string, made: PageFieldChange) => {
          await write("Tasks/page.md", from);
          expect((await change({ kind: "field", change: made })).status).toBe("saved");
          return read("Tasks/page.md");
        };
        for (const gone of [
          { kind: "remove", name: "priority" },
          { kind: "type", name: "priority", type: "text" },
          { kind: "add", name: "stage", type: "status" },
        ] satisfies PageFieldChange[]) {
          expect(await made(none, gone)).not.toContain("hidden-groups");
        }
        for (const kept of [
          { kind: "remove", name: "size" },
          { kind: "rename", name: "priority", to: "urgency" },
          { kind: "type", name: "size", type: "text" },
          { kind: "add", name: "color", type: "single-choice" },
        ] satisfies PageFieldChange[]) {
          expect(await made(none, kept)).toContain(HIDDEN);
        }
        // The view's own field comes first, whatever is added.
        expect(await made(explicit, { kind: "add", name: "stage", type: "status" })).toContain(
          HIDDEN,
        );
        const byStatus = board("group: status");
        expect(await made(byStatus, { kind: "type", name: "status", type: "text" })).not.toContain(
          "hidden-groups",
        );
      });
    });
  });

  test("refuses a setting that can't be read, naming why, and writes nothing", async () => {
    await writeTasks();
    const outcome = await change({
      kind: "view",
      name: "Board",
      settings: { group: "due", show: ["owner"] },
    });
    expect(outcome).toEqual({
      status: "refused",
      reason: "bad-view",
      issues: [
        {
          kind: "view",
          name: "Board",
          message: "The view Board groups by `due`, which isn't a status or single choice field.",
          viewOpens: true,
        },
        {
          kind: "view",
          name: "Board",
          message: "The view Board shows `owner`, which the Collection doesn't have.",
          viewOpens: true,
        },
      ],
    });
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("made against an older revision goes ahead when the view is the same, else answers", async () => {
    await writeTasks();
    const revision = revisionOf(TASKS);
    await change({ kind: "view", name: "All", settings: { layout: "list" } });
    const request: CollectionChangeRequest = {
      revision,
      change: { kind: "view", name: "Board", settings: { layout: "table" } },
    };
    expect(await changeCollection(nest, "Tasks", request)).toEqual({ status: "send-start-text" });
    const outcome = await changeCollection(nest, "Tasks", { ...request, startText: TASKS });
    expect(outcome).toMatchObject({ status: "saved" });
    const both = await read("Tasks/page.md");
    expect(both).toContain("        layout: table\n        group: status");
    expect(both).toContain("      - name: All\n        layout: list\n");
    const again: CollectionChangeRequest = {
      revision,
      startText: TASKS,
      change: { kind: "view", name: "Board", settings: { show: [] } },
    };
    expect(await changeCollection(nest, "Tasks", again)).toEqual({ status: "field-changed" });
  });
});

describe("a Collection's field", () => {
  test("is added after the others, a status with one status in each group", async () => {
    await writeTasks();
    const outcome = await change({
      kind: "field",
      change: { kind: "add", name: "stage", type: "status" },
    });
    const after = replaced(
      TASKS,
      "      due: {type: date} # the day it's due\n",
      "      due: {type: date} # the day it's due\n      stage: {type: status, choices: [{name: Not started, group: to-do}, {name: In progress, group: in-progress}, {name: Done, group: done}]}\n",
    );
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after));
    expect(
      await change({ kind: "field", change: { kind: "add", name: "due", type: "date" } }),
    ).toEqual({
      status: "refused",
      reason: "name-taken",
    });
  });

  test("changes its choices, its type and whether it always shows, in its own line", async () => {
    await writeTasks();
    await change({
      kind: "field",
      change: {
        kind: "choices",
        name: "priority",
        choices: [{ name: "Low" }, { name: "High", color: "red" }],
      },
    });
    await change({ kind: "field", change: { kind: "show", name: "due", show: "always" } });
    await change({ kind: "field", change: { kind: "type", name: "tags", type: "text" } });
    expect(await read("Tasks/page.md")).toBe(
      TASKS.replace(
        "      priority: {type: single-choice, choices: [{name: Low}, {name: High}]}",
        "      priority: {type: single-choice, choices: [{name: Low}, {name: High, color: red}]}",
      )
        .replace(
          "      due: {type: date} # the day it's due",
          "      due: {type: date, show: always} # the day it's due",
        )
        .replace(
          "      tags: {type: multi-choice, choices: [{name: login}, {name: web}]}",
          "      tags: {type: text, choices: [{name: login}, {name: web}]}",
        ),
    );
  });

  test("becomes a status with its choices edited in place, so what else they hold stays", async () => {
    const choices = "choices: [{name: Low, note: rare}, {name: High, group: done}]} # ranks";
    const line = "      priority: {type: single-choice, choices: [{name: Low}, {name: High}]}";
    await write(
      "Tasks/page.md",
      TASKS.replace(line, `      priority: {type: single-choice, ${choices}`),
    );
    const made = await change({
      kind: "field",
      change: { kind: "type", name: "priority", type: "status" },
    });
    expect(made).toMatchObject({ status: "saved", issues: [] });
    expect(await read("Tasks/page.md")).toBe(
      TASKS.replace(
        line,
        "      priority: {type: status, choices: [{name: Low, note: rare, group: to-do}, {name: High, group: done}]} # ranks",
      ),
    );
  });

  test("isn't changed when that would lose a choice that can't be read, which is named", async () => {
    const text = TASKS.replace("{name: High}", "{label: High}");
    await write("Tasks/page.md", text);
    for (const made of [
      { kind: "type", name: "priority", type: "status" },
      { kind: "choices", name: "priority", choices: [{ name: "Low" }] },
    ] satisfies PageFieldChange[]) {
      expect(await change({ kind: "field", change: made })).toEqual({
        status: "refused",
        reason: "unreadable-choice",
        entry: { place: 1, text: null },
      });
      expect(await read("Tasks/page.md")).toBe(text);
    }
  });

  test("renamed, is renamed in its views and in each item that has it", async () => {
    await writeTasks();
    const outcome = await change({
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    });
    const after = TASKS.replace(
      "      status:\n        type: status",
      "      stage:\n        type: status",
    )
      .replace("{field: status, not-in-group: done}", "{field: stage, not-in-group: done}")
      .replace("        show: [status, priority, due]", "        show: [stage, priority, due]")
      .replace("        group: status", "        group: stage")
      .replace(
        "        show: [status, priority, tags, due]",
        "        show: [stage, priority, tags, due]",
      );
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after));
    expect(await read("Tasks/fix-login.md")).toBe(
      replaced(
        FIX_LOGIN,
        "status: In progress # started Monday",
        "stage: In progress # started Monday",
      ),
    );
    expect(await read("Tasks/gate/page.md")).toBe(replaced(GATE, "status: Done", "stage: Done"));
    expect(await read("Tasks/plan-the-week.md")).toBe(NO_STATUS);
  });

  test("isn't renamed to a name an item's value already has, and nothing is written", async () => {
    await writeTasks();
    const outcome = await change({
      kind: "field",
      change: { kind: "rename", name: "priority", to: "title" },
    });
    expect(outcome).toEqual({ status: "refused", reason: "not-a-field" });
    await write(
      "Tasks/fix-login.md",
      FIX_LOGIN.replace("priority: High", "priority: High\nstage: 2"),
    );
    expect(
      await change({ kind: "field", change: { kind: "rename", name: "status", to: "stage" } }),
    ).toEqual({
      status: "refused",
      reason: "name-taken",
    });
    expect(await read("Tasks/page.md")).toBe(TASKS);
    expect(await read("Tasks/gate/page.md")).toBe(GATE);
  });

  test("renamed, takes in a value under the new name in an item without the old one", async () => {
    await writeTasks();
    await write(
      "Tasks/plan-the-week.md",
      NO_STATUS.replace("priority: Low", "priority: Low\nstage: Done"),
    );
    const outcome = await change({
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    });
    expect(outcome).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/plan-the-week.md")).toContain("stage: Done");
  });

  test("removed, leaves its views and takes its value from each item, but one that defines it", async () => {
    await writeTasks();
    const outcome = await change({ kind: "field", change: { kind: "remove", name: "status" } });
    const after = TASKS.replace(
      lines([
        "      status:",
        "        type: status",
        "        choices:",
        "          - {name: Not started, group: to-do}",
        "          - {name: In progress, group: in-progress, color: blue}",
        "          - {name: Done, group: done, color: green}",
      ]),
      "",
    )
      .replace("            - {field: status, not-in-group: done}\n", "")
      .replace("        show: [status, priority, due]", "        show: [priority, due]")
      .replace("        group: status\n", "")
      .replace(
        "        show: [status, priority, tags, due]",
        "        show: [priority, tags, due]",
      );
    expect(await read("Tasks/page.md")).toBe(after);
    expect(outcome).toEqual(saved(after));
    expect(await read("Tasks/fix-login.md")).toBe(
      replaced(FIX_LOGIN, "status: In progress # started Monday\n", ""),
    );
    // The local definition now applies to the existing value.
    expect(await read("Tasks/gate/page.md")).toBe(GATE);
  });

  test("removed, takes out each group of a filter left with no conditions", async () => {
    const todo = "{field: status, is: Done}";
    const due = "{field: due, is: today}";
    const cases: [string, string | null][] = [
      [`{any: [${due}, {all: [${todo}, {field: status, is-not: Done}]}]}`, `{any: [${due}]}`],
      [`{any: [${todo}, ${due}, ${todo}]}`, `{any: [${due}]}`],
      [`{all: [{any: [${todo}, ${due}]}, ${todo}]}`, `{all: [{any: [${due}]}]}`],
      [`{all: [${due}, {any: [{all: [${todo}]}]}]}`, `{all: [${due}]}`],
      [`{all: [{any: [${todo}]}, {all: [${todo}]}]}`, null],
    ];
    const page = (filter: string | null) =>
      TASKS.replace(
        "        layout: table\n",
        `        layout: table\n${filter === null ? "" : `        filter: ${filter}\n`}`,
      );
    const remove: CollectionChange = { kind: "field", change: { kind: "remove", name: "status" } };
    for (const [filter, left] of cases) {
      const written: string[] = [];
      for (const each of [filter, left]) {
        await write("Tasks/page.md", page(each));
        expect(await change(remove)).toMatchObject({ status: "saved", issues: [] });
        written.push(await read("Tasks/page.md"));
      }
      expect(written[0]).toBe(written[1]!);
    }
  });

  describe("used in multiple view settings", () => {
    const EVERYWHERE = `---
nido:
  schema: nido.page.v1
  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55
  collection:
    fields:
      stage: {type: status, choices: [{name: Open, group: to-do}, {name: Shut, group: done}]}
      starts: {type: date}
      ends: {type: date}
      period: {type: date-range}
    views:
      - name: Board
        layout: board
        filter:
          all:
            - {field: stage, not-in-group: done}
            - {field: starts, is: this-week}
            - any: [{field: ends, is: today}, {field: period, is: overdue}, {field: stage, is: Open}]
        sort: [{field: stage}, {field: starts, order: descending}, {field: ends}, {field: period}]
        group: stage
        hidden-groups: [Shut, null]
        show: [period, ends, starts, stage]
      - name: Month
        layout: calendar
        date: starts
      - {name: Weeks, layout: calendar, date: period, filter: {any: [{field: stage, is: Shut}]}}
      - name: Plan
        layout: timeline
        dates: [starts, ends]
      - {name: Periods, layout: timeline, dates: [period]}
---
`;
    const NAMES = ["stage", "starts", "ends", "period"];
    const changed = async (made: PageFieldChange) => {
      await write("Tasks/page.md", EVERYWHERE);
      expect(await change({ kind: "field", change: made })).toMatchObject({ status: "saved" });
      const text = await read("Tasks/page.md");
      const collection = collectionOf(text);
      expect(collection?.issues).toEqual([]);
      return { text, views: collection?.views ?? [] };
    };

    test.each(NAMES)("renaming %s updates every reference in every view", async (name) => {
      const { text } = await changed({ kind: "rename", name, to: "other" });
      expect(text).toBe(EVERYWHERE.replaceAll(new RegExp(`\\b${name}\\b`, "gu"), "other"));
    });

    test.each(NAMES)(
      "deleting %s removes all references and preserves unrelated settings",
      async (name) => {
        const before = collectionOf(EVERYWHERE)?.views ?? [];
        const { text, views } = await changed({ kind: "remove", name });
        expect(text).not.toMatch(new RegExp(`\\b${name}\\b`, "u"));
        expect(views.map((view) => view.name)).toEqual(before.map((view) => view.name));
        const [board, , , plan] = views;
        const left = NAMES.filter((each) => each !== name);
        expect(board?.sort.map((sort) => sort.field)).toEqual(left);
        expect(board?.show).toEqual(left.toReversed());
        expect(board?.group).toBe(name === "stage" ? null : "stage");
        expect(board?.hiddenGroups).toEqual(name === "stage" ? undefined : ["Shut", null]);
        const needsPair = name === "starts" || name === "ends";
        expect(plan?.dates).toEqual(needsPair ? undefined : ["starts", "ends"]);
      },
    );
  });

  test("isn't given a name that can't be a field's, or one that another has", async () => {
    await writeTasks();
    const refusals: [PageFieldChange, CollectionChangeRefusal][] = [
      [{ kind: "add", name: "title", type: "text" }, "not-a-field"],
      [{ kind: "add", name: " ", type: "text" }, "bad-name"],
      [{ kind: "rename", name: "due", to: "a\nb" }, "bad-name"],
      [{ kind: "rename", name: "due", to: "priority" }, "name-taken"],
    ];
    for (const [made, reason] of refusals) {
      expect(await change({ kind: "field", change: made })).toEqual({ status: "refused", reason });
    }
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });

  test("renamed, lists each item that couldn't be rewritten, and why", async () => {
    await writeTasks();
    await write("Tasks/key.md", "---\n? status\n: Done\n---\n");
    const runItemWrite = async <Result>(path: string, run: () => Promise<Result>) => {
      if (path === "Tasks/fix-login.md") throw new Error("disk");
      if (path === "Tasks/gate/page.md") await chmod(join(nest, path), 0o444);
      return run();
    };
    const outcome = await changeCollection(
      nest,
      "Tasks",
      {
        revision: revisionOf(TASKS),
        change: { kind: "field", change: { kind: "rename", name: "status", to: "stage" } },
      },
      { runItemWrite },
    );
    await chmod(join(nest, "Tasks/gate/page.md"), 0o644);
    if (outcome.status !== "saved") throw new Error(outcome.status);
    expect(outcome.skipped.toSorted((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "Tasks/fix-login.md", reason: "failed" },
      { path: "Tasks/gate/page.md", reason: "read-only" },
      { path: "Tasks/key.md", reason: "changes-more" },
    ]);
  });

  test("removed, takes out a filter left with no conditions", async () => {
    const dueOnly = TASKS.replace("            - {field: status, not-in-group: done}\n", "");
    await write("Tasks/page.md", dueOnly);
    await change({ kind: "field", change: { kind: "remove", name: "due" } });
    const text = await read("Tasks/page.md");
    expect(text).not.toContain("filter");
    expect(text).not.toContain("due");
    expect(text).toContain("        # soonest first\n        show: [status, priority]\n");
  });

  test("asks before rewriting a read-only item, and writes nothing until asked", async () => {
    await writeTasks();
    await chmod(join(nest, "Tasks/fix-login.md"), 0o444);
    const rename: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    };
    expect(await change(rename)).toEqual({
      status: "items-read-only",
      paths: ["Tasks/fix-login.md"],
    });
    expect(await change({ kind: "field", change: { kind: "remove", name: "status" } })).toEqual({
      status: "items-read-only",
      paths: ["Tasks/fix-login.md"],
    });
    expect(await read("Tasks/page.md")).toBe(TASKS);
    expect(await read("Tasks/gate/page.md")).toBe(GATE);
    const outcome = await change(rename, "Tasks", { writeAnyway: true });
    expect(outcome).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/fix-login.md")).toContain("stage: In progress");
    expect(await read("Tasks/gate/page.md")).toContain("stage: Done");
  });

  test("renamed again, finishes the items a rename left, and a rename back still works", async () => {
    await writeTasks();
    // Simulate a rename that updated the Collection but missed one item.
    const renamed = TASKS.replace("      status:\n", "      stage:\n");
    await write("Tasks/page.md", renamed);
    await write("Tasks/gate/page.md", GATE.replace("status: Done", "stage: Done"));
    const rename: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    };
    expect(await change(rename)).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/page.md")).toBe(renamed);
    expect(await read("Tasks/fix-login.md")).toContain("stage: In progress # started Monday");
    await write("Tasks/fix-login.md", FIX_LOGIN);
    const back: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "stage", to: "status" },
    };
    expect(await change(back)).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/page.md")).toContain("      status:\n        type: status");
    expect(await read("Tasks/gate/page.md")).toBe(GATE);
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN);
    expect(
      await change({ kind: "field", change: { kind: "rename", name: "owner", to: "lead" } }),
    ).toEqual({
      status: "refused",
      reason: "no-such-field",
    });
  });

  test("renamed or removed, lists an item whose frontmatter can't be read as skipped", async () => {
    await writeTasks();
    const broken = ["---", "title: [1", "status: Todo", "---", ""].join("\n");
    await write("Tasks/broken.md", broken);
    const skipped = [{ path: "Tasks/broken.md", reason: "unreadable" }];
    const rename: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    };
    expect(await change(rename)).toMatchObject({ status: "saved", skipped });
    expect(await read("Tasks/fix-login.md")).toContain("stage: In progress");
    const remove: CollectionChange = { kind: "field", change: { kind: "remove", name: "stage" } };
    expect(await change(remove)).toMatchObject({ status: "saved", skipped });
    expect(await read("Tasks/broken.md")).toBe(broken);
  });

  test("renamed, writes each item inside the way given to run its write", async () => {
    await writeTasks();
    const ran: string[] = [];
    const runItemWrite = async <Result>(path: string, write: () => Promise<Result>) => {
      // Check the file before and after the queued write runs.
      expect(await read(path)).not.toContain("stage:");
      const result = await write();
      if (path !== "Tasks/plan-the-week.md") expect(await read(path)).toContain("stage:");
      ran.push(path);
      return result;
    };
    const rename: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    };
    const revision = revisionOf(TASKS);
    const outcome = await changeCollection(
      nest,
      "Tasks",
      { revision, change: rename },
      { runItemWrite },
    );
    expect(outcome).toMatchObject({ status: "saved", skipped: [] });
    expect(ran.toSorted()).toEqual([
      "Tasks/fix-login.md",
      "Tasks/gate/page.md",
      "Tasks/plan-the-week.md",
    ]);
  });

  test("renamed, reaches the items the person's hidden-file rules show", async () => {
    await writeTasks();
    await write("Tasks/.draft.md", FIX_LOGIN);
    const rename: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "status", to: "stage" },
    };
    const revision = revisionOf(TASKS);
    const hidden = { hideDotfiles: false, hideGitIgnored: false, patterns: [], showHidden: false };
    await changeCollection(nest, "Tasks", { revision, change: rename }, { hidden });
    expect(await read("Tasks/.draft.md")).toContain("stage: In progress");
  });
});

describe("names written as numbers, without quotes", () => {
  const BUDGET = [
    "---",
    "nido:",
    "  schema: nido.page.v1",
    "  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55",
    "  collection:",
    "    fields:",
    "      2025: {type: number}",
    "      2026: {type: number}",
    "      app: {type: single-choice, choices: [{name: 1.10}]}",
    "    views:",
    "      - name: 1.10",
    "        layout: table",
    "        sort: [{field: 2026}]",
    "        show: [2025, 2026]",
    "        filter: {all: [{field: 2026, is: 5}, {field: 2025, is: 1}]}",
    "      - name: 2.0",
    "        layout: table",
    "---",
    "",
  ].join("\n");
  const viewsOf = (text: string) => collectionOf(text)?.views ?? [];

  test("a view is renamed, ordered and removed by its name as spelled", async () => {
    await write("Budget/page.md", BUDGET);
    await change({ kind: "order-views", names: ["2.0", "1.10"] }, "Budget");
    expect(viewsOf(await read("Budget/page.md")).map((view) => view.name)).toEqual(["2.0", "1.10"]);
    await change({ kind: "rename-view", name: "1.10", to: "1.20" }, "Budget");
    await change({ kind: "remove-view", name: "2.0" }, "Budget");
    expect(viewsOf(await read("Budget/page.md")).map((view) => view.name)).toEqual(["1.20"]);
  });

  test("a field is renamed, or removed, in the views that use it", async () => {
    await write("Budget/page.md", BUDGET);
    await write("Budget/item.md", "---\n2026: 5\n---\n");
    await change({ kind: "field", change: { kind: "rename", name: "2026", to: "2027" } }, "Budget");
    const renamed = await read("Budget/page.md");
    expect(collectionOf(renamed)?.issues).toEqual([]);
    expect(viewsOf(renamed)[0]).toMatchObject({
      show: ["2025", "2027"],
      sort: [{ field: "2027" }],
      filter: { parts: [{ field: "2027" }, { field: "2025" }] },
    });
    expect(await read("Budget/item.md")).toBe("---\n2027: 5\n---\n");
    await change({ kind: "field", change: { kind: "remove", name: "2027" } }, "Budget");
    const removed = await read("Budget/page.md");
    expect(collectionOf(removed)?.issues).toEqual([]);
    expect(viewsOf(removed)[0]).toMatchObject({
      show: ["2025"],
      sort: [],
      filter: { parts: [{ field: "2025" }] },
    });
  });

  test("a choice keeps its name when its field becomes a status", async () => {
    await write("Budget/page.md", BUDGET);
    await change(
      { kind: "field", change: { kind: "type", name: "app", type: "status" } },
      "Budget",
    );
    const app = collectionOf(await read("Budget/page.md"))?.fields.find(
      (field) => field.name === "app",
    );
    expect(app?.choices.map((choice) => choice.name)).toEqual(["1.10"]);
  });
});

describe("a Collection's field named like one of Chats' own", () => {
  const CHAT = [
    "---",
    "type: conversation",
    "schema: nido.chat-transcript.v1",
    "provider: nido-chats",
    'title: "Plan the trip"',
    "status: Done",
    "---",
    "",
  ].join("\n");
  const NOTE = ["---", "title: Notes", "provider: me", "---", ""].join("\n");

  async function writeWithProvider() {
    await writeTasks();
    await write(
      "Tasks/page.md",
      TASKS.replace(
        "      due: {type: date}",
        "      provider: {type: text}\n      due: {type: date}",
      ),
    );
    await write("Tasks/trip.md", CHAT);
    await write("Tasks/notes.md", NOTE);
  }

  test("renamed or removed, leaves a chat's own line alone", async () => {
    await writeWithProvider();
    const renamed = await change({
      kind: "field",
      change: { kind: "rename", name: "provider", to: "vendor" },
    });
    expect(renamed).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/trip.md")).toBe(CHAT);
    expect(await read("Tasks/notes.md")).toBe(replaced(NOTE, "provider: me", "vendor: me"));

    await writeWithProvider();
    const removed = await change({ kind: "field", change: { kind: "remove", name: "provider" } });
    expect(removed).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/trip.md")).toBe(CHAT);
    expect(await read("Tasks/notes.md")).toBe(replaced(NOTE, "provider: me\n", ""));
  });

  test("isn't the name a field is renamed to in a chat with a value, and nothing is written", async () => {
    await writeWithProvider();
    expect(
      await change({ kind: "field", change: { kind: "rename", name: "status", to: "archived" } }),
    ).toEqual({ status: "refused", reason: "name-taken" });
    expect(await read("Tasks/trip.md")).toBe(CHAT);
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });
});

describe("the items a field's change rewrites", () => {
  test("are those with its value, but one that defines a field being removed, and nothing is written", async () => {
    await writeTasks();
    const items = (made: PageFieldChange) => itemsChangedBy(nest, "Tasks", made);
    type Changed = Awaited<ReturnType<typeof itemsChangedBy>>;
    const paths = (...changed: string[]): Changed => ({ status: "items", paths: changed });
    expect(await items({ kind: "rename", name: "status", to: "stage" })).toEqual(
      paths("Tasks/fix-login.md", "Tasks/gate/page.md"),
    );
    expect(await items({ kind: "remove", name: "status" })).toEqual(paths("Tasks/fix-login.md"));
    expect(await items({ kind: "remove", name: "priority" })).toEqual(
      paths("Tasks/fix-login.md", "Tasks/plan-the-week.md"),
    );
    expect(await items({ kind: "type", name: "status", type: "text" })).toEqual(paths());
    // A rename to its own name changes nothing.
    expect(await items({ kind: "rename", name: "status", to: "status" })).toEqual(paths());
    // A change the Collection would refuse gives the reason, not the items with a value.
    await write("Tasks/gate/page.md", GATE.replace("status: Done", "status: Done\nowner: Kim"));
    const refused = (reason: "no-such-field" | "name-taken"): Changed => ({
      status: "refused",
      reason,
    });
    expect(await items({ kind: "remove", name: "owner" })).toEqual(refused("no-such-field"));
    for (const to of ["priority", "owner"]) {
      expect(await items({ kind: "rename", name: "status", to })).toEqual(refused("name-taken"));
    }
    expect(await read("Tasks/page.md")).toBe(TASKS);
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });
});

describe("a page with pages inside it that isn't a Collection yet", () => {
  test("without a `nido:` block, says what else is wrong with a change first", async () => {
    await write("Plain/page.md", "---\ntitle: Plain\n---\n");
    const add = async (view: CollectionViewInput) =>
      changeCollection(nest, "Plain", {
        revision: revisionOf(await read("Plain/page.md")),
        change: { kind: "add-view", view },
      });
    expect(
      await add({ name: "Soon", layout: "list", sort: [{ field: "due", order: "ascending" }] }),
    ).toMatchObject({ status: "refused", reason: "bad-view" });
    expect(await add({ name: "All", layout: "table" })).toEqual({
      status: "refused",
      reason: "no-nido-block",
    });
    expect(await read("Plain/page.md")).toBe("---\ntitle: Plain\n---\n");
  });

  test("says when the `nido:` block can't be added without changing something else", async () => {
    for (const text of ["---\n  title: A\n  tags: [a]\n---\n", "---\n{title: A}\n---\n"]) {
      await write("Plain/page.md", text);
      expect(
        await changeCollection(nest, "Plain", {
          revision: revisionOf(text),
          change: { kind: "add-view", view: { name: "All", layout: "table" } },
        }),
      ).toEqual({ status: "refused", reason: "changes-more" });
      expect(await read("Plain/page.md")).toBe(text);
    }
  });

  const PROJECT = [
    "---",
    "title: Trip",
    "nido:",
    "  schema: nido.page.v1",
    "  id: 0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18",
    "---",
    "Plans.",
    "",
  ].join("\n");

  test("becomes one with its first view or field", async () => {
    await write("Trip/page.md", PROJECT);
    await change({ kind: "add-view", view: { name: "All", layout: "table" } }, "Trip");
    const withView = replaced(
      PROJECT,
      "  id: 0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18\n",
      "  id: 0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18\n  collection:\n    views:\n      - name: All\n        layout: table\n",
    );
    expect(await read("Trip/page.md")).toBe(withView);
    await write("Trip/page.md", PROJECT);
    await change(
      { kind: "field", change: { kind: "add", name: "booked", type: "checkbox" } },
      "Trip",
    );
    expect(await read("Trip/page.md")).toBe(
      replaced(
        PROJECT,
        "  id: 0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18\n",
        "  id: 0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18\n  collection:\n    fields:\n      booked: {type: checkbox}\n",
      ),
    );
  });

  test("answers that a view or field it doesn't have isn't there", async () => {
    await write("Trip/page.md", PROJECT);
    expect(await change({ kind: "remove-view", name: "All" }, "Trip")).toEqual({
      status: "refused",
      reason: "no-such-view",
    });
    expect(
      await change({ kind: "field", change: { kind: "remove", name: "booked" } }, "Trip"),
    ).toEqual({
      status: "refused",
      reason: "no-such-field",
    });
  });
});

describe("a Collection that repeats too much through YAML aliases to be read whole", () => {
  const REST =
    "The page repeats too much through YAML aliases, so the rest of its fields and views aren't read.";
  const ISSUE: FieldIssue = { kind: "field", name: null, message: REST };
  const UNREAD: CollectionChangeOutcome = { status: "refused", reason: "collection-unreadable" };
  const page = (choices: number, view = "First") => {
    const names = Array.from({ length: choices }, (_, at) => `{name: c${at}}`).join(", ");
    const fields = Array.from(
      { length: 100 },
      (_, at) => `f${at}: {type: single-choice, choices: *c}`,
    );
    return [
      "---",
      "nido:",
      "  schema: nido.page.v1",
      "  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55",
      "  collection:",
      "    fields:",
      `      c: {type: single-choice, choices: &c [${names}]}`,
      ...fields.map((field) => `      ${field}`),
      "      late: {type: number}",
      "    views:",
      `      - {name: ${view}, layout: list, show: [late]}`,
      "---",
      "",
    ].join("\n");
  };

  test("keeps a view as it is, since its settings can't be checked", async () => {
    const text = page(1500);
    await write("Tasks/page.md", text);
    for (const made of [
      { kind: "view", name: "First", settings: { show: ["c"] } },
      { kind: "add-view", view: { name: "Second", layout: "list" } },
    ] satisfies CollectionChange[]) {
      expect(await change(made)).toEqual(UNREAD);
      expect(await read("Tasks/page.md")).toBe(text);
    }
    await write("Tasks/page.md", page(20));
    const settings = { show: ["c"] };
    expect(await change({ kind: "view", name: "First", settings })).toMatchObject({ issues: [] });
  });

  /** Views that share a long list of shown fields, so only the first few are read. */
  const sharedViews = () => {
    const shown = Array.from({ length: 8000 }, () => "a").join(", ");
    const views = Array.from({ length: 100 }, (_, at) => `v${at}, layout: list, show: *s`);
    return [
      "---",
      "nido:",
      "  schema: nido.page.v1",
      "  id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55",
      "  collection:",
      "    fields: {a: {type: text}}",
      "    views:",
      "      - {name: First, layout: list}",
      `      - {name: Second, layout: list, show: &s [${shown}]}`,
      ...views.map((view) => `      - {name: ${view}}`),
      "---",
      "",
    ].join("\n");
  };

  test("changes a view that is read before the limit", async () => {
    await write("Tasks/page.md", sharedViews());
    const set = (name: string) =>
      change({ kind: "view", name, settings: { layout: "table", group: null } });
    const outcome = await set("First");
    if (outcome.status !== "saved") throw new Error(outcome.status);
    expect(outcome.issues.at(-1)).toEqual(ISSUE);
    expect(await set("v99")).toEqual(UNREAD);
  });

  test("loses a view when asked, though fewer are read then", async () => {
    const text = sharedViews();
    await write("Tasks/page.md", text);
    const count = collectionOf(text)!.views.length;
    expect(await change({ kind: "remove-view", name: "First" })).toMatchObject({
      status: "saved",
      issues: [ISSUE],
    });
    expect(collectionOf(await read("Tasks/page.md"))?.views).toHaveLength(count - 1);
  });

  test("isn't changed past the limit, which would leave a field or view unread", async () => {
    /** Find the largest count that still lets Core read the entire Collection. */
    const most = (text: (count: number) => string) => {
      let [whole, over] = [1, 4000];
      while (over - whole > 1) {
        const count = Math.floor((whole + over) / 2);
        if (collectionOf(text(count))?.issues.length === 0) whole = count;
        else over = count;
      }
      return whole;
    };
    const choices = most((count) => page(count));
    const name = "x".repeat(most((count) => page(choices, "x".repeat(count))));
    const text = page(choices, name);
    await write("Tasks/page.md", text);
    for (const made of [
      { kind: "add-view", view: { name: "New", layout: "list" } },
      { kind: "rename-view", name, to: `${name}x` },
      { kind: "view", name, settings: { sort: [{ field: "late", order: "ascending" }] } },
      { kind: "field", change: { kind: "add", name: "new", type: "text" } },
    ] satisfies CollectionChange[]) {
      expect(await change(made)).toMatchObject(UNREAD);
      expect(await read("Tasks/page.md")).toBe(text);
    }
    const settings: ViewSettings = { layout: "table" };
    expect(await change({ kind: "view", name, settings })).toMatchObject({ issues: [] });
    // Only one view is still readable. Reject a longer name that would hide it too.
    const cut = text.replace("    views:\n", "    views:\n      - {name: a, layout: list}\n");
    await write("Tasks/page.md", cut);
    expect(collectionOf(cut)?.views).toHaveLength(1);
    const to = "y".repeat(3000);
    expect(await change({ kind: "rename-view", name: "a", to })).toMatchObject(UNREAD);
  });

  test("saves other changes, and says that not all of it is read", async () => {
    await write("Tasks/page.md", page(1500));
    for (const made of [
      { kind: "field", change: { kind: "add", name: "new", type: "text" } },
      { kind: "field", change: { kind: "rename", name: "late", to: "later" } },
      { kind: "field", change: { kind: "remove", name: "f99" } },
      { kind: "rename-view", name: "First", to: "One" },
      { kind: "remove-view", name: "One" },
    ] satisfies CollectionChange[]) {
      expect(await change(made)).toMatchObject({ status: "saved", issues: [ISSUE] });
    }
  });
});

describe("refusing a change", () => {
  test("to a page that isn't a folder, which has no items", async () => {
    await write("note.md", "---\ntitle: Note\n---\n");
    const revision = revisionOf(await read("note.md"));
    expect(
      await changeCollection(nest, "note.md", {
        revision,
        change: { kind: "remove-view", name: "All" },
      }),
    ).toEqual({ status: "refused", reason: "not-a-page-folder" });
  });

  test("to a folder's `page.md` rather than its folder, as a view is run", async () => {
    await writeTasks();
    const request: CollectionChangeRequest = {
      revision: revisionOf(TASKS),
      change: { kind: "remove-view", name: "All" },
    };
    expect(await changeCollection(nest, "Tasks/page.md", request)).toEqual({
      status: "refused",
      reason: "not-a-page-folder",
    });
    expect(await changeCollection(nest, "./Tasks/", request)).toMatchObject({ status: "saved" });
  });

  test("that isn't one, sent as data", async () => {
    await writeTasks();
    const malformed: unknown[] = [
      { kind: "views" },
      { kind: "add-view", view: { name: "X", layout: "grid" } },
      { kind: "add-view", view: { name: "X", layout: "list", sort: "due" } },
      {
        kind: "add-view",
        view: { name: "X", layout: "list", filter: { match: "all", parts: [{ field: "due" }] } },
      },
      { kind: "view", name: "Board", settings: { show: "due" } },
      { kind: "view", name: "Board", settings: { checkbox: "true" } },
      { kind: "view", name: "Board", settings: { checkbox: null } },
      { kind: "view", name: "Board", settings: { picture: "true" } },
      { kind: "view", name: "Board", settings: { hiddenGroups: "Done" } },
      { kind: "view", name: "Board", settings: { hiddenGroups: null } },
      { kind: "view", name: "Board", settings: { hiddenGroups: ["Done", 1] } },
      { kind: "add-view", view: { name: "X", layout: "list", checkbox: 1 } },
      { kind: "view", name: "Board", settings: [] },
      { kind: "order-views", names: "All" },
      { kind: "rename-view", name: "Board" },
      { kind: "field", change: { kind: "add", name: "x", type: "colour" } },
    ];
    for (const made of malformed) {
      const request = JSON.parse(
        JSON.stringify({ revision: revisionOf(TASKS), change: made }),
      ) satisfies unknown;
      expect(await changeCollection(nest, "Tasks", request)).toEqual({
        status: "refused",
        reason: "bad-change",
      });
    }
    expect(await read("Tasks/page.md")).toBe(TASKS);
  });
});

describe("renaming or deleting a Collection field's choice", () => {
  const VIEWS_ON_CHOICES = TASKS.replace(
    lines(VIEW_LINES.board),
    lines([
      "      - name: Board",
      "        layout: board",
      "        filter: {any: [{field: status, is: Done}, {field: status, is-not: In progress}, {field: tags, has: web}, {field: status, in-group: done}]}",
      "        hidden-groups: [Done, Waiting, null] # not now",
      "      - name: By priority",
      "        layout: board",
      "        group: priority",
      "        filter: {all: [{field: status, is: Done}]}",
      "        hidden-groups: [Done, High]",
    ]),
  );
  const renamed = (choice: string, to: string, name = "status"): CollectionChange => ({
    kind: "field",
    change: { kind: "rename-choice", name, choice, to },
  });
  const removed = (choice: string, name = "status"): CollectionChange => ({
    kind: "field",
    change: { kind: "remove-choice", name, choice },
  });
  async function writeAll() {
    await writeTasks();
    await write("Tasks/page.md", VIEWS_ON_CHOICES);
  }

  test("a rename is made in its definition, the views and each item that has it", async () => {
    await writeAll();
    const outcome = await change(renamed("Done", "Finished"));
    const text = VIEWS_ON_CHOICES.replaceAll("{name: Done,", "{name: Finished,")
      .replaceAll("is: Done", "is: Finished")
      .replace("[Done, Waiting, null]", "[Finished, Waiting, null]");
    expect(await read("Tasks/page.md")).toBe(text);
    expect(outcome).toMatchObject({ status: "saved", skipped: [], text });
    // The Collection's field wins over the item's own, so its value is the Collection's.
    expect(await read("Tasks/gate/page.md")).toBe(GATE.replace("Done", "Finished"));
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN);
    await change(renamed("web", "site", "tags"));
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN.replace("web", "site"));
    expect(await read("Tasks/page.md")).toContain("{field: tags, has: site}");
  });

  test("a rename to a value an item's list has already leaves it there once", async () => {
    await writeAll();
    await write("Tasks/fix-login.md", FIX_LOGIN.replace("[login, web]", "[login, site, web]"));
    await change(renamed("web", "site", "tags"));
    expect(await read("Tasks/fix-login.md")).toBe(
      FIX_LOGIN.replace("[login, web]", "[login, site]"),
    );
  });

  test("a renamed column that shows doesn't take on a hidden one's name and hide", async () => {
    await writeAll();
    await change(renamed("In progress", "Waiting"));
    expect(await read("Tasks/page.md")).toContain("hidden-groups: [Done, null] # not now");
    await writeAll();
    await change(renamed("Done", "Waiting"));
    expect(await read("Tasks/page.md")).toContain("hidden-groups: [Waiting, null] # not now");
  });

  test("changes the hidden columns of a board with no `group` and no status field", async () => {
    await writeTasks();
    const status = TASKS.slice(TASKS.indexOf("      status:\n"), TASKS.indexOf("      priority:"));
    const text = (hidden: string) =>
      TASKS.replace(status, "").replace("        group: status\n", hidden);
    await write("Tasks/page.md", text("        hidden-groups: [Low, null]\n"));
    await change(renamed("Low", "Later", "priority"));
    expect(await read("Tasks/page.md")).toContain("hidden-groups: [Later, null]\n");
    await change(removed("Later", "priority"), "Tasks", { removeFromItems: true });
    expect(await read("Tasks/page.md")).toContain("hidden-groups: [null]\n");
  });

  test("a delete asks first when items have it, then takes it out everywhere", async () => {
    await writeAll();
    expect(await change(removed("Done"))).toEqual({
      status: "items-have-choice",
      paths: ["Tasks/gate/page.md"],
    });
    expect(await read("Tasks/page.md")).toBe(VIEWS_ON_CHOICES);
    expect(await read("Tasks/gate/page.md")).toBe(GATE);

    expect(await change(removed("Done"), "Tasks", { removeFromItems: true })).toMatchObject({
      status: "saved",
      skipped: [],
    });
    expect(await read("Tasks/page.md")).toBe(
      VIEWS_ON_CHOICES.replace("          - {name: Done, group: done, color: green}\n", "")
        .replace("{field: status, is: Done}, ", "")
        .replace("        filter: {all: [{field: status, is: Done}]}\n", "")
        .replace("[Done, Waiting, null]", "[Waiting, null]"),
    );
    expect(await read("Tasks/gate/page.md")).toBe(GATE.replace("status: Done\n", ""));
    await change(removed("web", "tags"), "Tasks", { removeFromItems: true });
    expect(await read("Tasks/fix-login.md")).toBe(FIX_LOGIN.replace("[login, web]", "[login]"));
  });

  test("a delete takes out every copy in an item's list, and a list left empty", async () => {
    await writeTasks();
    const tags = (list: string) => FIX_LOGIN.replace("tags: [login, web]\n", list);
    await write("Tasks/fix-login.md", tags("tags: [web, login, web, 1.10]\n"));
    await write("Tasks/only.md", tags("tags: [web]\n"));
    await change(removed("web", "tags"), "Tasks", { removeFromItems: true });
    expect(await read("Tasks/fix-login.md")).toBe(tags("tags: [login, 1.10]\n"));
    expect(await read("Tasks/only.md")).toBe(tags(""));
  });

  test("a condition on a status group stays, though a choice has the group's name", async () => {
    await writeTasks();
    const text = TASKS.replace("{name: Done, group: done", "{name: done, group: done");
    await write("Tasks/page.md", text);
    await change(renamed("done", "Finished"));
    expect(await read("Tasks/page.md")).toBe(text.replace("{name: done,", "{name: Finished,"));
  });

  test("a delete takes one condition out once, however it's written", async () => {
    await writeTasks();
    const text = (parts: string) =>
      TASKS.replace("            - {field: status, not-in-group: done}\n", parts);
    const kept = "            - {field: due, is: today}\n";
    const odd = "            - {field: status, is: Done, is-not: Done}\n";
    await write("Tasks/page.md", text(kept + odd));
    await change(removed("Done"), "Tasks", { removeFromItems: true });
    expect(await read("Tasks/page.md")).toBe(
      text(kept).replace("          - {name: Done, group: done, color: green}\n", ""),
    );
  });

  test("a delete takes out each group of a filter left with no conditions", async () => {
    await writeAll();
    const text = (filter: string) =>
      VIEWS_ON_CHOICES.replace("filter: {all: [{field: status, is: Done}]}", `filter: ${filter}`);
    const due = "{field: due, is: today}";
    const done = "{field: status, is: Done}";
    await write("Tasks/page.md", text(`{any: [${due}, {all: [${done}, {any: [${done}]}]}]}`));
    await change(removed("Done"), "Tasks", { removeFromItems: true });
    expect(await read("Tasks/page.md")).toContain(`filter: {any: [${due}]}\n`);
    await write("Tasks/page.md", text(`{any: [{all: [${done}]}]}`));
    await change(removed("Done"), "Tasks", { removeFromItems: true });
    expect(collectionOf(await read("Tasks/page.md"))?.views[2]?.filter).toBeNull();
  });

  test("a delete of one no item has is made at once, and the last hidden column's list goes", async () => {
    await writeAll();
    expect(await change(removed("High", "priority"))).toMatchObject({
      status: "items-have-choice",
      paths: ["Tasks/fix-login.md"],
    });
    await write("Tasks/page.md", VIEWS_ON_CHOICES.replace("[Done, High]", "[High]"));
    await write("Tasks/fix-login.md", NO_STATUS);
    expect((await change(removed("High", "priority"))).status).toBe("saved");
    expect(collectionOf(await read("Tasks/page.md"))?.views[2]).not.toHaveProperty("hiddenGroups");
  });

  test("a delete made without asking leaves an item that gets the choice meanwhile, and lists it", async () => {
    await writeAll();
    await write("Tasks/gate/page.md", NO_STATUS);
    const late = FIX_LOGIN.replace("status: In progress", "status: Done");
    // Set the task to Done after Core checks for uses of Done but before it writes the task.
    const meanwhile: CollectionChangeOptions = {
      runItemWrite: async (path, run) => {
        if (path === "Tasks/fix-login.md") await write(path, late);
        return run();
      },
    };
    const request = { revision: revisionOf(VIEWS_ON_CHOICES), change: removed("Done") };
    expect(await changeCollection(nest, "Tasks", request, meanwhile)).toMatchObject({
      status: "saved",
      skipped: [{ path: "Tasks/fix-login.md", reason: "has-choice" }],
    });
    expect(await read("Tasks/fix-login.md")).toBe(late);

    // Retrying the delete now requires confirmation before Core can clear Done from the task.
    expect(await change(removed("Done"))).toEqual({
      status: "items-have-choice",
      paths: ["Tasks/fix-login.md"],
    });
    expect(await change(removed("Done"), "Tasks", { removeFromItems: true })).toMatchObject({
      status: "saved",
      skipped: [],
    });
    expect(await read("Tasks/fix-login.md")).not.toContain("Done");
  });

  test("a rename still reaches an item that gets the choice meanwhile", async () => {
    await writeAll();
    const late = FIX_LOGIN.replace("status: In progress", "status: Done");
    const request = { revision: revisionOf(VIEWS_ON_CHOICES), change: renamed("Done", "Finished") };
    const outcome = await changeCollection(nest, "Tasks", request, {
      runItemWrite: async (path, run) => {
        if (path === "Tasks/fix-login.md") await write(path, late);
        return run();
      },
    });
    expect(outcome).toMatchObject({ status: "saved", skipped: [] });
    expect(await read("Tasks/fix-login.md")).toBe(late.replace("Done", "Finished"));
  });

  test("a rename is followed by an `is-not` condition, and one to the same name writes nothing", async () => {
    await writeAll();
    await change(renamed("In progress", "Doing"));
    expect(await read("Tasks/page.md")).toContain("{field: status, is-not: Doing}");
    await writeAll();
    expect(await change(renamed("Done", "Done"))).toEqual(saved(VIEWS_ON_CHOICES));
    expect(await read("Tasks/page.md")).toBe(VIEWS_ON_CHOICES);
    expect(await read("Tasks/gate/page.md")).toBe(GATE);
  });

  test("a choice listed twice is removed both times, and the field's own issues are answered", async () => {
    await writeTasks();
    const done = "          - {name: Done, group: done, color: green}\n";
    const twice = TASKS.replace(done, done + done);
    await write("Tasks/page.md", twice);
    const doing = await change(renamed("In progress", "Doing"));
    expect(doing).toMatchObject({ status: "saved", issues: [{ kind: "field", name: "status" }] });
    await change(removed("Done"), "Tasks", { removeFromItems: true });
    expect(await read("Tasks/page.md")).toBe(
      TASKS.replace(done, "").replace("{name: In progress,", "{name: Doing,"),
    );
  });

  test("asks about read-only items once it may remove, and finishes when made again", async () => {
    await writeAll();
    await chmod(join(nest, "Tasks/gate/page.md"), 0o444);
    expect(await change(renamed("Done", "Finished"))).toEqual({
      status: "items-read-only",
      paths: ["Tasks/gate/page.md"],
    });
    expect((await change(removed("Done"))).status).toBe("items-have-choice");
    expect(await change(removed("Done"), "Tasks", { removeFromItems: true })).toEqual({
      status: "items-read-only",
      paths: ["Tasks/gate/page.md"],
    });
    expect(await read("Tasks/page.md")).toBe(VIEWS_ON_CHOICES);

    const cases: [CollectionChange, string][] = [
      [renamed("Done", "Finished"), "status: Finished\n"],
      [removed("Done"), ""],
    ];
    for (const [made, left] of cases) {
      await chmod(join(nest, "Tasks/gate/page.md"), 0o644);
      await writeAll();
      const extra = { removeFromItems: true };
      // The item can't be rewritten the first time.
      const failing: CollectionChangeOptions = {
        runItemWrite: (path, write) =>
          path === "Tasks/gate/page.md" ? Promise.reject(new Error("busy")) : write(),
      };
      const revision = revisionOf(VIEWS_ON_CHOICES);
      const request = { revision, change: made, ...extra };
      expect(await changeCollection(nest, "Tasks", request, failing)).toMatchObject({
        status: "saved",
        skipped: [{ path: "Tasks/gate/page.md", reason: "failed" }],
      });
      const once = await read("Tasks/page.md");
      expect(await change(made, "Tasks", extra)).toMatchObject({ status: "saved", skipped: [] });
      expect(await read("Tasks/page.md")).toBe(once);
      expect(await read("Tasks/gate/page.md")).toBe(GATE.replace("status: Done\n", left));
    }
  });

  test("leaves a chat's own line alone, and a value the field doesn't read as the choice", async () => {
    await writeTasks();
    const chat = "---\nschema: nido.chat-transcript.v1\nprovider: High\npriority: High\n---\n";
    const text = TASKS.replace("      priority:", "      provider:");
    await write(
      "Tasks/page.md",
      text
        .replaceAll("[status, priority", "[status, provider")
        .replaceAll("[priority,", "[provider,"),
    );
    await write("Tasks/chat.md", chat);
    await write("Tasks/list.md", "---\nprovider: [High]\n---\n");
    await write("Tasks/has.md", "---\nprovider: High\n---\n");
    await change(renamed("High", "Top", "provider"));
    expect(await read("Tasks/chat.md")).toBe(chat);
    expect(await read("Tasks/list.md")).toBe("---\nprovider: [High]\n---\n");
    expect(await read("Tasks/has.md")).toBe("---\nprovider: Top\n---\n");
  });

  test("is refused, with nothing written, when it can't be", async () => {
    await writeAll();
    const cases: [CollectionChange, CollectionChangeRefusal][] = [
      [renamed("Done", "In progress"), "name-taken"],
      [renamed("Done", " "), "bad-name"],
      [renamed("Gone", "New"), "no-such-choice"],
      [renamed("a", "b", "due"), "choices"],
      [removed("a", "due"), "choices"],
      [removed("a", "none"), "no-such-field"],
    ];
    for (const [made, reason] of cases) {
      expect(await change(made)).toEqual({ status: "refused", reason });
    }
    for (const made of [
      { kind: "rename-choice", name: "status", choice: "Done" },
      { kind: "rename-choice", name: "status", choice: 1, to: "x" },
      { kind: "remove-choice", name: "status" },
    ]) {
      const request = JSON.parse(
        JSON.stringify({
          revision: revisionOf(VIEWS_ON_CHOICES),
          change: { kind: "field", change: made },
        }),
      ) satisfies unknown;
      expect(await changeCollection(nest, "Tasks", request)).toEqual({
        status: "refused",
        reason: "bad-change",
      });
    }
    expect(await read("Tasks/page.md")).toBe(VIEWS_ON_CHOICES);
  });
});
