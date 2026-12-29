import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  DEFAULT_HIDDEN_RULES,
  readPageFieldsAt,
  runCollectionView,
  type HiddenRules,
} from "@nido/core";
import { configureCliColor, path as pathStyle, secondary, successStrong } from "../ui/style.js";
import {
  runCreateField,
  runCreateView,
  runDeleteSetting,
  runRenameSetting,
  type SetupCommandDeps,
  type ViewOptions,
} from "./collection-setup.js";

const TASKS = `---
title: Tasks
nido:
  schema: nido.page.v1
  collection:
    fields:
      status:
        type: status
        choices:
          - {name: Not started, group: to-do}
          - {name: Done, group: done}
      priority:
        type: single-choice
        choices: [{name: Low}, {name: High}]
      due: {type: date}
    views:
      - name: All
        layout: table
        show: [status, priority, due]
      - name: Board
        layout: board
        group: status
---
# Tasks
`;

const FIX_LOGIN = "---\ntitle: Fix login\nstatus: Done\npriority: High\n---\nText.\n";
const GATE = "---\ntitle: Gate\nstatus: Not started\n---\n";
const PLAN = "---\ntitle: Plan\ndue: 2027-01-15\n---\n";
const NOTES = `---
mood: Calm
nido:
  schema: nido.page.v1
  fields:
    mood: {type: single-choice, choices: [{name: Calm}]}
---
Notes.
`;

const FILES: Record<string, string> = {
  ".nido/nest.json": "{}\n",
  "Tasks/page.md": TASKS,
  "Tasks/fix-login.md": FIX_LOGIN,
  "Tasks/gate.md": GATE,
  "Tasks/plan.md": PLAN,
  "Projects/page.md": "---\ntitle: Projects\nnido:\n  schema: nido.page.v1\n---\n",
  "Projects/garden.md": "---\ntitle: Garden\n---\n",
  // Folders whose page has no `nido:` block, as another app writes them.
  "Plain/page.md": "---\ntitle: Plain # mine\n---\nText.\n",
  "Plain/b.md": "# B\n",
  "Bare/page.md": "# Bare\n",
  "notes.md": NOTES,
};

// Windows and root can write in a folder that doesn't allow it.
const permissionsApply = process.platform !== "win32" && process.getuid?.() !== 0;

let nest = "";

beforeEach(async () => {
  configureCliColor("never");
  nest = await mkdtemp(join(tmpdir(), "nido-cli-collection-setup-"));
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), text);
  }
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

/** Runs `run` with output captured, from `cwd` in the Nest. */
async function captured(
  run: (deps: SetupCommandDeps) => Promise<boolean>,
  cwd = nest,
  hidden?: HiddenRules,
) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await run({
    cwd,
    ...(hidden && { hidden: async () => hidden }),
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
  });
  return { ok, out, err };
}

const text = (path: string) => readFile(join(nest, path), "utf8");

/** The field `name` as the page at `path` reads it, with where it comes from. */
async function definitionOf(path: string, name: string) {
  const read = await readPageFieldsAt(nest, path);
  return read.fields.find((field) => field.name === name)?.definition;
}

const viewsOf = async (path: string) =>
  (await runCollectionView(nest, path)).views.map((view) => ({
    name: view.name,
    layout: view.layout,
    group: view.group,
    show: view.show,
  }));

const refused = (line: string) => ({ ok: false, out: [], err: [line] });

describe("nido create field", () => {
  test("adds a field to a Collection, which its items then have", async () => {
    expect(
      await captured((deps) => runCreateField("Tasks", "points", "number", [], {}, deps)),
    ).toEqual({ ok: true, out: ["Created the field `points` (Number) in `Tasks`."], err: [] });
    expect(await definitionOf("Tasks/fix-login.md", "points")).toMatchObject({ type: "number" });
  });

  test("takes a choice field's choices, and a status's groups", async () => {
    await captured((deps) =>
      runCreateField("Tasks", "area", "multi-choice", ["Home", "Work, mostly"], {}, deps),
    );
    expect((await definitionOf("Tasks/fix-login.md", "area"))?.choices).toEqual([
      expect.objectContaining({ name: "Home" }),
      expect.objectContaining({ name: "Work, mostly" }),
    ]);
    const stage = await captured((deps) =>
      runCreateField(
        "Tasks",
        "stage",
        "status",
        ["Backlog", "Ready"],
        { inProgress: ["Doing"], done: ["Shipped"] },
        deps,
      ),
    );
    expect(stage.out).toEqual(["Created the field `stage` (Status) in `Tasks`."]);
    expect(
      (await definitionOf("Tasks/fix-login.md", "stage"))?.choices.map(({ name, group }) => ({
        name,
        group,
      })),
    ).toEqual([
      { name: "Backlog", group: "to-do" },
      { name: "Ready", group: "to-do" },
      { name: "Doing", group: "in-progress" },
      { name: "Shipped", group: "done" },
    ]);
  });

  test("starts a status with no statuses given with one in each group", async () => {
    await captured((deps) => runCreateField("Tasks", "stage", "status", [], {}, deps));
    expect(
      (await definitionOf("Tasks/fix-login.md", "stage"))?.choices.map(({ name }) => name),
    ).toEqual(["Not started", "In progress", "Done"]);
  });

  test("adds a page's own field when the path is a page's file", async () => {
    expect(
      await captured((deps) => runCreateField("notes.md", "energy", "number", [], {}, deps)),
    ).toEqual({ ok: true, out: ["Created the field `energy` (Number) in `notes.md`."], err: [] });
    expect(await definitionOf("notes.md", "energy")).toMatchObject({ type: "number" });
    expect(await definitionOf("Tasks/fix-login.md", "energy")).toBeUndefined();
  });

  test("makes a page with pages inside it a Collection", async () => {
    await captured((deps) => runCreateField("Projects", "owner", "text", [], {}, deps));
    expect(await definitionOf("Projects/garden.md", "owner")).toMatchObject({ type: "text" });
  });

  test("refuses what can't be a field, with the reason, and writes nothing", async () => {
    const cases: [string, string, string[], { inProgress?: string[] }, string][] = [
      [
        "points",
        "colour",
        [],
        {},
        "`colour` isn't a type of field. Use text, number, checkbox, date, date-time, date-range, single-choice, multi-choice, status, url, email, or phone.",
      ],
      ["points", "number", ["1"], {}, "Number fields don't support choices."],
      [
        "area",
        "single-choice",
        ["Home"],
        { inProgress: ["Doing"] },
        "only a Status field has groups.",
      ],
      ["status", "text", [], {}, "it already has a field named `status`."],
      ["title", "text", [], {}, "`title` is the page's title, not a field."],
      ["area", "single-choice", ["Home", "Home"], {}, "each choice needs a name, given once."],
    ];
    for (const [name, type, choices, groups, reason] of cases) {
      expect(
        await captured((deps) => runCreateField("Tasks", name, type, choices, groups, deps)),
      ).toEqual(refused(`Unable to create the field \`${name}\` in \`Tasks\`: ${reason}`));
    }
    expect(await text("Tasks/page.md")).toBe(TASKS);
  });
  test("gives a folder's page its `nido:` block when it has none, then adds the field", async () => {
    expect(
      await captured((deps) => runCreateField("Plain", "points", "number", [], {}, deps)),
    ).toEqual({ ok: true, out: ["Created the field `points` (Number) in `Plain`."], err: [] });
    expect(await text("Plain/page.md")).toMatch(
      /^---\ntitle: Plain # mine\nnido:\n {2}schema: nido\.page\.v1\n {2}id: [0-9a-f-]{36}\n {2}collection:\n/,
    );
    expect(await text("Plain/page.md")).toEndWith("---\nText.\n");
    expect(await definitionOf("Plain/b.md", "points")).toMatchObject({ type: "number" });
    // Only the folder's own page changes, and no `title:` is written.
    expect(await text("Plain/b.md")).toBe("# B\n");
    await captured((deps) => runCreateField("Bare", "points", "number", [], {}, deps));
    expect(await text("Bare/page.md")).toMatch(/^---\nnido:\n/);
  });

  test("says why when a folder's page can't get its `nido:` block, and leaves the page", async () => {
    await chmod(join(nest, "Plain/page.md"), 0o444);
    await mkdir(join(nest, "Repo/.git"), { recursive: true });
    await mkdir(join(nest, "Repo/Plans"));
    await writeFile(join(nest, "Repo/Plans/page.md"), "# Plans\n");
    for (const path of ["Plain", "Repo/Plans"]) {
      const before = await text(`${path}/page.md`);
      expect(
        await captured((deps) => runCreateField(path, "points", "number", [], {}, deps)),
      ).toEqual(
        refused(
          `Unable to create the field \`points\` in \`${path}\`: the required \`nido:\` block can't be added to \`page.md\` because the file is read-only or in a Git repository.`,
        ),
      );
      expect(await text(`${path}/page.md`)).toBe(before);
    }
  });

  test("says when a folder's frontmatter can't take the `nido:` block safely", async () => {
    const indented = "---\n  title: A\n  tags: [a]\n---\n";
    await writeFile(join(nest, "Plain/page.md"), indented);
    expect(
      await captured((deps) => runCreateField("Plain", "points", "number", [], {}, deps)),
    ).toEqual(
      refused(
        "Unable to create the field `points` in `Plain`: Nido can't change it without changing something else in the frontmatter.",
      ),
    );
    expect(await text("Plain/page.md")).toBe(indented);
  });

  test("creates a field or a view in a folder whose `page.md` is empty", async () => {
    await writeFile(join(nest, "Plain/page.md"), "");
    expect(
      await captured((deps) => runCreateField("Plain", "points", "number", [], {}, deps)),
    ).toEqual({ ok: true, out: ["Created the field `points` (Number) in `Plain`."], err: [] });
    expect(await definitionOf("Plain/b.md", "points")).toMatchObject({ type: "number" });
    await writeFile(join(nest, "Plain/page.md"), "");
    expect(await captured((deps) => runCreateView("Plain", "All", "table", {}, deps))).toEqual({
      ok: true,
      out: ["Created the view `All` (Table) in `Plain`."],
      err: [],
    });
  });

  test("refuses a page's own field in a file with no `nido:` block to keep it in", async () => {
    expect(
      await captured((deps) => runCreateField("Tasks/plan.md", "note", "text", [], {}, deps)),
    ).toEqual(
      refused(
        "Unable to create the field `note` in `Tasks/plan.md`: it has no `nido:` block to keep its fields in.",
      ),
    );
    expect(await text("Tasks/plan.md")).toBe(PLAN);
  });
});

describe("nido create view", () => {
  test("adds a view with its settings, and a taken name gets (2)", async () => {
    expect(
      await captured((deps) =>
        runCreateView(
          "Tasks",
          "Soon",
          "list",
          { sort: "due", descending: true, show: ["due", "priority"] },
          deps,
        ),
      ),
    ).toEqual({ ok: true, out: ["Created the view `Soon` (List) in `Tasks`."], err: [] });
    const board = await captured((deps) =>
      runCreateView("Tasks", "Board", "board", { group: "priority" }, deps),
    );
    expect(board.out).toEqual(["Created the view `Board (2)` (Board) in `Tasks`."]);
    expect((await viewsOf("Tasks")).slice(2)).toEqual([
      { name: "Soon", layout: "list", group: null, show: ["due", "priority"] },
      { name: "Board (2)", layout: "board", group: "priority", show: [] },
    ]);
    expect(await text("Tasks/page.md")).toContain("sort: [{field: due, order: descending}]");
  });

  test("makes a page with pages inside it a Collection", async () => {
    await captured((deps) => runCreateView("Projects", "All", "table", {}, deps));
    expect(await viewsOf("Projects")).toEqual([
      { name: "All", layout: "table", group: null, show: [] },
    ]);
  });

  test("gives a folder's page its `nido:` block only for a view it can save", async () => {
    const before = await text("Plain/page.md");
    expect(
      await captured((deps) => runCreateView("Plain", "Soon", "list", { sort: "due" }, deps)),
    ).toEqual(
      refused(
        "Unable to create the view `Soon` in `Plain`: The view Soon sorts by `due`, which the Collection doesn't have.",
      ),
    );
    expect(await text("Plain/page.md")).toBe(before);
    const made = await captured((deps) => runCreateView("Plain", "All", "table", {}, deps));
    expect(made).toEqual({
      ok: true,
      out: ["Created the view `All` (Table) in `Plain`."],
      err: [],
    });
    expect(await viewsOf("Plain")).toEqual([
      { name: "All", layout: "table", group: null, show: [] },
    ]);
  });

  test("refuses what can't be a view, with the reason, and writes nothing", async () => {
    const cases: [string, string, string, ViewOptions, string][] = [
      ["Tasks", "Cards", "list", { descending: true }, "`--descending` needs `--sort`."],
      [
        "Tasks",
        "Cards",
        "grid",
        {},
        "`grid` isn't a layout. Use list, table, board, calendar, timeline, or gallery.",
      ],
      [
        "Tasks",
        "Cards",
        "board",
        { group: "owner" },
        "The view Cards groups by `owner`, which the Collection doesn't have.",
      ],
      [
        "Tasks",
        "A, B",
        "table",
        {},
        "a view's name can't be blank or have a comma, a double quote or `-->`.",
      ],
      ["notes.md", "All", "table", {}, "it isn't a page with pages inside it."],
    ];
    for (const [path, name, layout, settings, reason] of cases) {
      expect(await captured((deps) => runCreateView(path, name, layout, settings, deps))).toEqual(
        refused(`Unable to create the view \`${name}\` in \`${path}\`: ${reason}`),
      );
    }
    expect(await text("Tasks/page.md")).toBe(TASKS);
  });
});

describe("nido rename", () => {
  test("says how many items a field's rename changes, and goes ahead with --yes", async () => {
    expect(
      await captured((deps) => runRenameSetting("field", "Tasks", "status", "stage", {}, deps)),
    ).toEqual(
      refused(
        "Unable to rename the field `status` in `Tasks`: this change affects 2 items. Run the command again with `--yes` to confirm.",
      ),
    );
    expect(await text("Tasks/page.md")).toBe(TASKS);
    expect(
      await captured((deps) =>
        runRenameSetting("field", "Tasks", "status", "stage", { yes: true }, deps),
      ),
    ).toEqual({
      ok: true,
      out: ["Renamed the field `status` to `stage` in `Tasks` and 2 items."],
      err: [],
    });
    expect(await text("Tasks/gate.md")).toBe(GATE.replace("status:", "stage:"));
    expect(await text("Tasks/page.md")).toContain("group: stage");
  });

  test("doesn't count or change items the hidden-file settings hide", async () => {
    const hidden = { ...DEFAULT_HIDDEN_RULES, patterns: ["**/gate.md"] };
    const rename = (options: { yes?: boolean }) =>
      captured(
        (deps) => runRenameSetting("field", "Tasks", "status", "stage", options, deps),
        nest,
        hidden,
      );
    expect((await rename({})).err[0]).toContain("this change affects 1 item.");
    expect((await rename({ yes: true })).out).toEqual([
      "Renamed the field `status` to `stage` in `Tasks` and 1 item.",
    ]);
    expect(await text("Tasks/gate.md")).toBe(GATE);
  });

  test.skipIf(!permissionsApply)(
    "leaves an item it couldn't change out of the count, says why, and fails",
    async () => {
      // The file can be written, but its folder doesn't allow the replacement file.
      const folder = join(nest, "Tasks/shut");
      await mkdir(folder);
      await writeFile(join(folder, "page.md"), GATE);
      await chmod(folder, 0o555);
      try {
        expect(
          await captured((deps) =>
            runRenameSetting("field", "Tasks", "status", "stage", { yes: true }, deps),
          ),
        ).toEqual({
          ok: false,
          out: ["Renamed the field `status` to `stage` in `Tasks` and 2 items."],
          err: [
            "`Tasks/shut/page.md` still has `status`: the system didn't allow the change. Run the same command again to finish.",
          ],
        });
        expect(await text("Tasks/shut/page.md")).toBe(GATE);
      } finally {
        await chmod(folder, 0o755);
      }
    },
  );

  test("renames a field no item has, a view, or a page's own field without asking", async () => {
    await captured((deps) => runCreateField("Tasks", "points", "number", [], {}, deps));
    expect(
      (await captured((deps) => runRenameSetting("field", "Tasks", "points", "size", {}, deps)))
        .out,
    ).toEqual(["Renamed the field `points` to `size` in `Tasks`."]);
    expect(
      (await captured((deps) => runRenameSetting("view", "Tasks", "Board", "Cards", {}, deps))).out,
    ).toEqual(["Renamed the view `Board` to `Cards` in `Tasks`."]);
    expect((await viewsOf("Tasks")).map((view) => view.name)).toEqual(["All", "Cards"]);
    expect(
      (await captured((deps) => runRenameSetting("field", "notes.md", "mood", "feeling", {}, deps)))
        .out,
    ).toEqual(["Renamed the field `mood` to `feeling` in `notes.md`."]);
    expect(await text("notes.md")).toContain("feeling: Calm");
  });

  test("refuses a rename it can't make, with the reason", async () => {
    const cases: ["field" | "view", string, string, string, string][] = [
      ["field", "Tasks", "owner", "lead", "it has no field named `owner`."],
      [
        "field",
        "Tasks",
        "status",
        "priority",
        "a field or an item's value already has the name `priority`.",
      ],
      ["field", "Tasks", "status", " ", "a field's name can't be blank or have a line break."],
      ["field", "Tasks", "status", "title", "`title` is the page's title, not a field."],
      ["view", "Tasks", "Cards", "Deck", "it has no view named `Cards`."],
      ["view", "Tasks", "Board", "All", "it already has a view named `All`."],
      [
        "field",
        "Tasks/fix-login.md",
        "status",
        "stage",
        "`status` belongs to the Collection. Change the field on the Collection.",
      ],
    ];
    // An item has a value for `owner`, which the Collection doesn't define.
    const plan = PLAN.replace("due:", "owner: Kim\ndue:");
    await writeFile(join(nest, "Tasks/plan.md"), plan);
    for (const [kind, path, name, to, reason] of cases) {
      // The reason comes first: `--yes` isn't asked for a change that can't be made.
      for (const options of [{}, { yes: true }]) {
        expect(
          await captured((deps) => runRenameSetting(kind, path, name, to, options, deps)),
        ).toEqual(refused(`Unable to rename the ${kind} \`${name}\` in \`${path}\`: ${reason}`));
      }
    }
    expect(await text("Tasks/page.md")).toBe(TASKS);
    expect(await text("Tasks/plan.md")).toBe(plan);
  });
});

describe("nido delete field and view", () => {
  test("says how many items a field's removal changes, and goes ahead with --yes", async () => {
    expect(
      await captured((deps) => runDeleteSetting("field", "Tasks", "priority", {}, deps)),
    ).toEqual(
      refused(
        "Unable to delete the field `priority` from `Tasks`: this change affects 1 item. Run the command again with `--yes` to confirm.",
      ),
    );
    expect(
      await captured((deps) => runDeleteSetting("field", "Tasks", "priority", { yes: true }, deps)),
    ).toEqual({
      ok: true,
      out: ["Deleted the field `priority` from `Tasks` and 1 item."],
      err: [],
    });
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN.replace("priority: High\n", ""));
    expect(await definitionOf("Tasks/fix-login.md", "priority")).toBeUndefined();
  });

  test("deletes a view, or a page's own field, without asking", async () => {
    expect(await captured((deps) => runDeleteSetting("view", "Tasks", "Board", {}, deps))).toEqual({
      ok: true,
      out: ["Deleted the view `Board` from `Tasks`."],
      err: [],
    });
    expect((await viewsOf("Tasks")).map((view) => view.name)).toEqual(["All"]);
    expect(
      (await captured((deps) => runDeleteSetting("field", "notes.md", "mood", {}, deps))).out,
    ).toEqual(["Deleted the field `mood` from `notes.md`."]);
    expect(await text("notes.md")).not.toContain("mood");
  });

  test("lists the read-only items it would change, and writes nothing", async () => {
    await chmod(join(nest, "Tasks/gate.md"), 0o444);
    expect(
      await captured((deps) => runDeleteSetting("field", "Tasks", "status", { yes: true }, deps)),
    ).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to delete the field `status` from `Tasks`: these items are read-only:",
        "  Tasks/gate.md",
      ],
    });
    expect(await text("Tasks/page.md")).toBe(TASKS);
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });

  test("says an item whose frontmatter can't be read wasn't checked, and that the change still saved", async () => {
    await writeFile(join(nest, "Tasks/bad.md"), "---\npoints: [1\n---\n");
    await captured((deps) => runCreateField("Tasks", "points", "number", [], {}, deps));
    expect(
      await captured((deps) => runRenameSetting("field", "Tasks", "points", "size", {}, deps)),
    ).toEqual({
      ok: true,
      out: ["Renamed the field `points` to `size` in `Tasks`."],
      err: [
        "The frontmatter in `Tasks/bad.md` couldn't be read. Fix the frontmatter, then run the same command again.",
      ],
    });
    expect(await captured((deps) => runDeleteSetting("field", "Tasks", "size", {}, deps))).toEqual({
      ok: true,
      out: ["Deleted the field `size` from `Tasks`."],
      err: [
        "The frontmatter in `Tasks/bad.md` couldn't be read. Fix the frontmatter, then run `nido unset Tasks/bad.md size` if it has `size`.",
      ],
    });
  });

  test("quotes the suggested command's arguments when a shell needs it", async () => {
    const cases: [string, string, string][] = [
      ["Book train", "Due date", 'nido unset "Tasks/Book train.md" "Due date"'],
      ["cost", "$ spent", "nido unset Tasks/cost.md '$ spent'"],
      ["it's $5", "cost", "nido unset 'Tasks/it'\\''s $5.md' cost"],
      ["dash", "-x", "nido unset -- Tasks/dash.md -x"],
    ];
    for (const [file, field, command] of cases) {
      const path = join(nest, `Tasks/${file}.md`);
      await writeFile(path, "---\nbad: [1\n---\n");
      await captured((deps) => runCreateField("Tasks", field, "number", [], {}, deps));
      const { err } = await captured((deps) => runDeleteSetting("field", "Tasks", field, {}, deps));
      expect(err).toHaveLength(1);
      expect(err[0]).toEndWith(`then run \`${command}\` if it has \`${field}\`.`);
      await rm(path);
    }
  });

  test("names the current folder, and styles the verb, type, path and command", async () => {
    expect(
      (
        await captured(
          (deps) => runCreateField(".", "size", "number", [], {}, deps),
          join(nest, "Tasks"),
        )
      ).out,
    ).toEqual(["Created the field `size` (Number) in `.` (Current path)."]);
    configureCliColor("always");
    const bold = successStrong("Created");
    expect(
      (await captured((deps) => runCreateField("Tasks", "points", "number", [], {}, deps))).out,
    ).toEqual([
      `${bold} the field \`points\` ${secondary("(Number)")} in \`${pathStyle("Tasks")}\`.`,
    ]);
    const { err } = await captured((deps) =>
      runDeleteSetting("field", "Tasks", "status", {}, deps),
    );
    // The line's own red starts again after the path and the flag.
    expect(err).toEqual([
      "\u001b[31mUnable to delete the field `status` from `\u001b[36mTasks\u001b[31m`: this change affects 2 items. Run the command again with `\u001b[36m--yes\u001b[31m` to confirm.\u001b[39m",
    ]);
  });

  test("updates the blocks in other pages that list a renamed or deleted view", async () => {
    const block = (views: string) =>
      `<!-- nido:collection views="${views}" -->\n[Tasks](Tasks/page.md)\n`;
    await writeFile(join(nest, "home.md"), block("Board, All"));
    await writeFile(join(nest, "today.md"), block("All"));
    expect(
      await captured((deps) => runRenameSetting("view", "Tasks", "Board", "Cards", {}, deps)),
    ).toEqual({
      ok: true,
      out: ["Renamed the view `Board` to `Cards` in `Tasks` and in 1 page that shows it."],
      err: [],
    });
    expect(await text("home.md")).toBe(block("Cards, All"));
    expect(await text("today.md")).toBe(block("All"));
    expect(await captured((deps) => runDeleteSetting("view", "Tasks", "Cards", {}, deps))).toEqual({
      ok: true,
      out: ["Deleted the view `Cards` from `Tasks` and from 1 page that shows it."],
      err: [],
    });
    expect(await text("home.md")).toBe(block("All"));
  });

  test("says which pages still list the view, and why, and fails", async () => {
    const block = '<!-- nido:collection views="Board, All" -->\n[Tasks](../Tasks/page.md)\n';
    await mkdir(join(nest, "Home"));
    await writeFile(join(nest, "Home/locked.md"), block);
    await chmod(join(nest, "Home/locked.md"), 0o444);
    expect(
      await captured(
        (deps) => runRenameSetting("view", "../Tasks", "Board", "Cards", {}, deps),
        join(nest, "Home"),
      ),
    ).toEqual({
      ok: false,
      out: ["Renamed the view `Board` to `Cards` in `../Tasks`."],
      err: [
        "`locked.md` still lists the view `Board`: the file is read-only. Replace `Board` with `Cards` in the Collection block.",
      ],
    });
    expect(await captured((deps) => runDeleteSetting("view", "Tasks", "All", {}, deps))).toEqual({
      ok: false,
      out: ["Deleted the view `All` from `Tasks`."],
      err: [
        "`Home/locked.md` still lists the view `All`: the file is read-only. Remove `All` from the Collection block.",
      ],
    });
  });

  test("says when other pages couldn't be checked for the view, and that the change saved", async () => {
    const unchecked = async () => ({ updated: [], skipped: [], checked: false });
    expect(
      await captured((deps) =>
        runRenameSetting(
          "view",
          "Tasks",
          "Board",
          "Cards",
          {},
          { ...deps, updateBlocks: unchecked },
        ),
      ),
    ).toEqual({
      ok: true,
      out: ["Renamed the view `Board` to `Cards` in `Tasks`."],
      err: [
        "Unable to check other pages for Collection blocks that list `Board`. Those blocks may show `Board` as a missing view.",
      ],
    });
  });

  test("refuses a field or view it doesn't have", async () => {
    expect(await captured((deps) => runDeleteSetting("view", "Tasks", "Cards", {}, deps))).toEqual(
      refused("Unable to delete the view `Cards` from `Tasks`: it has no view named `Cards`."),
    );
    // An item has a value for it, and `--yes` still isn't asked for.
    await writeFile(join(nest, "Tasks/plan.md"), PLAN.replace("due:", "owner: Kim\ndue:"));
    for (const options of [{}, { yes: true }]) {
      expect(
        await captured((deps) => runDeleteSetting("field", "Tasks", "owner", options, deps)),
      ).toEqual(
        refused("Unable to delete the field `owner` from `Tasks`: it has no field named `owner`."),
      );
    }
  });
});
