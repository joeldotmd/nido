import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as frontmatter from "../utils/frontmatter.js";
import { savePageField } from "./page-field-save.js";
import {
  changePageField,
  type FieldChoiceInput,
  type PageFieldChange,
  type PageFieldChangeOutcome,
  type PageFieldChangeRefusal,
  type PageFieldChangeRequest,
  type UnreadableChoice,
} from "./page-own-fields.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-own-fields-"));
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const ID = "0194f1a2-8d21-7f05-a3b6-2c7e4f9a0b18";

const TRIP = [
  "---",
  "title: Trip to Lisbon",
  "budget: 1200 # euros",
  "booked: true",
  "nido:",
  "  schema: nido.page.v1",
  `  id: ${ID}`,
  "  fields:",
  "    budget: {type: number}",
  "    booked: {type: checkbox}",
  "---",
  "# Trip",
  "",
].join("\n");

const revisionOf = (text: string) => createHash("sha256").update(text).digest("hex");

async function write(path: string, text: string) {
  await mkdir(join(nest, path, ".."), { recursive: true });
  await writeFile(join(nest, path), text);
  return revisionOf(text);
}

const read = (path: string) => readFile(join(nest, path), "utf8");

/** Makes `change` on the page as read now. */
async function change(path: string, made: PageFieldChange) {
  return changePageField(nest, path, { revision: revisionOf(await read(path)), change: made });
}

/** `text` with `from` replaced by `to`, once, failing when `from` isn't there. */
function replaced(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, to);
}

describe("adding a field", () => {
  test("writes its definition after the others, keeping every other character", async () => {
    await write("trip.md", TRIP);
    const outcome = await change("trip.md", { kind: "add", name: "due", type: "date" });
    const after = replaced(
      TRIP,
      "    booked: {type: checkbox}\n",
      "    booked: {type: checkbox}\n    due: {type: date}\n",
    );
    expect(await read("trip.md")).toBe(after);
    expect(outcome).toEqual({
      status: "saved",
      text: after,
      revision: revisionOf(after),
      issues: [],
    });
  });

  test("a status field starts with one status in each group", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "add", name: "stage", type: "status" });
    expect(await read("trip.md")).toContain(
      "    stage: {type: status, choices: [{name: Not started, group: to-do}, {name: In progress, group: in-progress}, {name: Done, group: done}]}\n",
    );
  });

  test("with choices and Always show, and the mapping when the page has none", async () => {
    await write("plain.md", `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n---\n`);
    await change("plain.md", {
      kind: "add",
      name: "mood",
      type: "single-choice",
      choices: [{ name: "calm", color: "green" }, { name: "busy" }],
      show: "always",
    });
    expect(await read("plain.md")).toBe(
      `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  fields:\n    mood: {type: single-choice, choices: [{name: calm, color: green}, {name: busy}], show: always}\n---\n`,
    );
  });

  test("refuses a name that is taken, the title, or one that is blank", async () => {
    await write("trip.md", TRIP);
    const refused = (reason: PageFieldChangeRefusal): PageFieldChangeOutcome => ({
      status: "refused",
      reason,
    });
    expect(await change("trip.md", { kind: "add", name: "budget", type: "text" })).toEqual(
      refused("name-taken"),
    );
    expect(await change("trip.md", { kind: "add", name: "title", type: "text" })).toEqual(
      refused("not-a-field"),
    );
    expect(await change("trip.md", { kind: "add", name: " ", type: "text" })).toEqual(
      refused("bad-name"),
    );
    expect(await read("trip.md")).toBe(TRIP);
  });

  test("refuses one its Collection defines, since the Collection's type wins", async () => {
    await write(
      "tasks/page.md",
      `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  collection:\n    fields:\n      due: {type: date}\n---\n`,
    );
    await write("tasks/fix.md", `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n---\n`);
    expect(await change("tasks/fix.md", { kind: "add", name: "due", type: "text" })).toEqual({
      status: "refused",
      reason: "name-taken",
    });
  });
});

describe("names and choices that aren't plain", () => {
  test("a field whose name has unusual characters can be changed, saved to and removed", async () => {
    // YAML's writer spells some of these with its own escapes, such as `\\_` for a no-break space.
    const odd = [
      "\u00a0",
      "\u202f",
      "\u2028",
      "\u2029",
      "\u0085",
      "\u007f",
      "\u001f",
      "\0",
      "\t",
      "\\",
      '"',
    ];
    for (const name of [
      ...odd.map((each) => `Prix${each}?`),
      "Prix\u00a0",
      "\u3000東京",
      "東京\u3000",
      "\u2003Paid",
      "?Paid",
      ":Paid",
      "-Paid",
      "? Paid",
      ":star:",
      "x".repeat(1000),
    ]) {
      await write("trip.md", TRIP);
      expect((await change("trip.md", { kind: "add", name, type: "number" })).status).toBe("saved");
      const saved = await savePageField(nest, "trip.md", {
        revision: revisionOf(await read("trip.md")),
        name,
        value: 5,
      });
      expect(saved.status).toBe("saved");
      for (const made of [
        { kind: "show", name, show: "never" },
        { kind: "type", name, type: "text" },
        { kind: "rename", name, to: "cost" },
        { kind: "rename", name: "cost", to: name },
        { kind: "remove", name },
      ] satisfies PageFieldChange[]) {
        expect((await change("trip.md", made)).status).toBe("saved");
      }
      expect(await read("trip.md")).toBe(TRIP);
    }
  });

  test("a name too long for YAML to hold on one line isn't written", async () => {
    const name = "x".repeat(1100);
    for (const text of [TRIP, TRIP.replace(/ {2}fields:\n(?: {4}.*\n)*/u, "")]) {
      await write("trip.md", text);
      expect((await change("trip.md", { kind: "add", name, type: "number" })).status).toBe(
        "refused",
      );
      expect(await read("trip.md")).toBe(text);
    }
    await write("trip.md", TRIP);
    expect((await change("trip.md", { kind: "rename", name: "budget", to: name })).status).toBe(
      "refused",
    );
    expect(await read("trip.md")).toBe(TRIP);
    // One written by another app can still be removed.
    await write("trip.md", replaced(TRIP, "    budget: {", `    "${name}": {`));
    expect((await change("trip.md", { kind: "remove", name })).status).toBe("saved");
    expect(await read("trip.md")).toBe(replaced(TRIP, "    budget: {type: number}\n", ""));
  });

  test("an empty list of choices isn't written, and a type without choices takes none", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "add", name: "mood", type: "single-choice", choices: [] });
    expect(await read("trip.md")).toContain("    mood: {type: single-choice}\n");
    expect(
      await change("trip.md", { kind: "add", name: "x", type: "text", choices: [{ name: "a" }] }),
    ).toEqual({ status: "refused", reason: "choices" });
    await change("trip.md", { kind: "choices", name: "mood", choices: [{ name: "calm" }] });
    await change("trip.md", { kind: "choices", name: "mood", choices: [] });
    expect(await read("trip.md")).toContain("    mood: {type: single-choice}\n");
    // Sent as data, a group no status has.
    const request = JSON.parse(
      JSON.stringify({
        revision: revisionOf(await read("trip.md")),
        change: {
          kind: "add",
          name: "y",
          type: "status",
          choices: [{ name: "a", group: "later" }],
        },
      }),
    ) satisfies unknown;
    expect(await changePageField(nest, "trip.md", request)).toEqual({
      status: "refused",
      reason: "choices",
    });
  });
});

describe("a field the page's Collection also defines", () => {
  const COLLECTION = `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  collection:\n    fields:\n      estimate: {type: number}\n---\n`;
  const ITEM = `---\nestimate: 3\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  fields:\n    estimate: {type: text}\n    notes: {type: text}\n---\n`;

  test("removing the item's own copy keeps the value, which the Collection's field shows", async () => {
    await write("tasks/page.md", COLLECTION);
    await write("tasks/fix.md", ITEM);
    await change("tasks/fix.md", { kind: "remove", name: "estimate" });
    expect(await read("tasks/fix.md")).toBe(replaced(ITEM, "    estimate: {type: text}\n", ""));
  });

  test("other changes to it are refused, since the Collection's field wins", async () => {
    await write("tasks/page.md", COLLECTION);
    await write("tasks/fix.md", ITEM);
    const changes: PageFieldChange[] = [
      { kind: "rename", name: "estimate", to: "hours" },
      { kind: "type", name: "estimate", type: "date" },
      { kind: "show", name: "estimate", show: "always" },
      { kind: "choices", name: "estimate", choices: [] },
    ];
    for (const made of changes) {
      expect(await change("tasks/fix.md", made)).toEqual({
        status: "refused",
        reason: "collection-field",
      });
    }
    expect(await read("tasks/fix.md")).toBe(ITEM);
  });
});

describe("renaming a field", () => {
  test("renames its definition and its value in one write, each in its place", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "rename", name: "budget", to: "cost" });
    expect(await read("trip.md")).toBe(
      replaced(
        replaced(TRIP, "budget: 1200 # euros", "cost: 1200 # euros"),
        "    budget: {type: number}",
        "    cost: {type: number}",
      ),
    );
  });

  test("refuses a name a value or another field has, or a field the page doesn't define", async () => {
    await write("trip.md", TRIP.replace("booked: true\n", "booked: true\nnotes: x\n"));
    const before = await read("trip.md");
    for (const to of ["booked", "notes"]) {
      expect(await change("trip.md", { kind: "rename", name: "budget", to })).toEqual({
        status: "refused",
        reason: "name-taken",
      });
    }
    expect(await change("trip.md", { kind: "rename", name: "notes", to: "memo" })).toEqual({
      status: "refused",
      reason: "no-such-field",
    });
    expect(await read("trip.md")).toBe(before);
  });

  test("refuses a name that can't be a field's, and one kept is no change", async () => {
    await write("trip.md", TRIP);
    for (const [to, reason] of [
      ["title", "not-a-field"],
      ["nido", "not-a-field"],
      [" ", "bad-name"],
      ["a\nb", "bad-name"],
    ] satisfies [string, PageFieldChangeRefusal][]) {
      expect(await change("trip.md", { kind: "rename", name: "budget", to })).toEqual({
        status: "refused",
        reason,
      });
    }
    expect(await change("trip.md", { kind: "add", name: "a\nb", type: "text" })).toEqual({
      status: "refused",
      reason: "bad-name",
    });
    expect((await change("trip.md", { kind: "rename", name: "budget", to: "budget" })).status).toBe(
      "saved",
    );
    expect(await read("trip.md")).toBe(TRIP);
  });

  test("refuses the name of a value it would take on, or of its Collection's field", async () => {
    // `budget` has no value of its own, so the value there would show as its.
    const text = TRIP.replace("budget: 1200 # euros", "notes: x");
    await write(
      "tasks/page.md",
      `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  collection:\n    fields:\n      due: {type: date}\n---\n`,
    );
    await write("tasks/trip.md", text);
    for (const to of ["notes", "due"]) {
      expect(await change("tasks/trip.md", { kind: "rename", name: "budget", to })).toEqual({
        status: "refused",
        reason: "name-taken",
      });
    }
    expect(await read("tasks/trip.md")).toBe(text);
  });

  test("answers with the issues of the field under its new name, and of no other", async () => {
    await write("trip.md", TRIP.replace("1200", "lots").replace("booked: true", "booked: soon"));
    const outcome = await change("trip.md", { kind: "rename", name: "budget", to: "cost" });
    expect(outcome.status === "saved" && outcome.issues).toEqual([
      { kind: "field", name: "cost", message: "`cost` isn't a number." },
    ]);
  });
});

describe("removing a field", () => {
  test("removes its definition and its value in one write", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "remove", name: "budget" });
    expect(await read("trip.md")).toBe(
      replaced(replaced(TRIP, "budget: 1200 # euros\n", ""), "    budget: {type: number}\n", ""),
    );
  });
});

/** The page with a field `mood` of a type that takes choices, written as `choices`. */
const withChoices = (choices: string, type = "single-choice") =>
  TRIP.replace(
    "    booked: {type: checkbox}",
    `    booked: {type: checkbox}\n    mood:\n      type: ${type}\n${choices}`,
  );

/** Choices with an entry that can't be read, and the first such entry as a refusal names it. */
const UNREADABLE: [string, UnreadableChoice][] = [
  ["[Open, Waiting, Closed]", { place: 0, text: "Open" }],
  ["[{name: Open}, 1.10]", { place: 1, text: "1.10" }],
  ["[{name: Open}, {color: red}]", { place: 1, text: null }],
  ["[{name: Open}, null]", { place: 1, text: null }],
  ["{open: Open, closed: Closed}", { place: null, text: null }],
  ["Open", { place: null, text: "Open" }],
];

describe("changing a field's type", () => {
  test("keeps the value as written, with a warning when it doesn't fit", async () => {
    await write("trip.md", TRIP);
    const outcome = await change("trip.md", { kind: "type", name: "booked", type: "date" });
    expect(await read("trip.md")).toBe(
      replaced(TRIP, "    booked: {type: checkbox}", "    booked: {type: date}"),
    );
    expect(outcome.status === "saved" && outcome.issues).toEqual([
      { kind: "field", name: "booked", message: "`booked` isn't a date, such as 2027-01-15." },
    ]);
  });

  test("to a status, gives choices without a group the first group, or the three statuses", async () => {
    await write(
      "trip.md",
      TRIP.replace(
        "    booked: {type: checkbox}",
        "    booked: {type: checkbox}\n    mood: {type: single-choice, choices: [{name: calm}]}",
      ),
    );
    await change("trip.md", { kind: "type", name: "mood", type: "status" });
    expect(await read("trip.md")).toContain(
      "    mood: {type: status, choices: [{name: calm, group: to-do}]}\n",
    );
    await change("trip.md", { kind: "type", name: "budget", type: "status" });
    expect(await read("trip.md")).toContain(
      "    budget: {type: status, choices: [{name: Not started, group: to-do}, {name: In progress, group: in-progress}, {name: Done, group: done}]}\n",
    );
  });

  test("to a status, keeps a choice's name as it's spelled, so the value still fits", async () => {
    await write(
      "trip.md",
      TRIP.replace(
        "    booked: {type: checkbox}",
        "    booked: {type: checkbox}\n    app: {type: single-choice, choices: [{name: 1.10}, {name: 007}]}",
      ).replace("booked: true", "booked: true\napp: 1.10"),
    );
    const outcome = await change("trip.md", { kind: "type", name: "app", type: "status" });
    expect(outcome.status === "saved" && outcome.issues).toEqual([]);
    expect(await read("trip.md")).toContain(
      "    app: {type: status, choices: [{name: 1.10, group: to-do}, {name: 007, group: to-do}]}\n",
    );
  });

  test("to a status, adds only the groups, so everything else in the choices stays", async () => {
    for (const eol of ["\n", "\r\n"]) {
      for (const [before, after] of [
        [
          "      choices:\n        # First\n        - {name: Open, note: ask first} # why\n        - name: Shut # s\n          color: red\n        - {name: Open}\n        - {name: Late, group: done}",
          "      choices:\n        # First\n        - {name: Open, note: ask first, group: to-do} # why\n        - name: Shut # s\n          color: red\n          group: to-do\n        - {name: Open, group: to-do}\n        - {name: Late, group: done}",
        ],
        [
          "      choices: [{name: Open, group: null}, {name: Shut}] # two",
          "      choices: [{name: Open, group: to-do}, {name: Shut, group: to-do}] # two",
        ],
      ] satisfies [string, string][]) {
        const text = withChoices(before).replaceAll("\n", eol);
        await write("trip.md", text);
        const outcome = await change("trip.md", { kind: "type", name: "mood", type: "status" });
        expect(outcome.status).toBe("saved");
        expect(await read("trip.md")).toBe(
          withChoices(after).replace("type: single-choice", "type: status").replaceAll("\n", eol),
        );
      }
    }
  });

  test("to a status, reads the page as often for many choices as for a few", async () => {
    const parses = async (count: number, oneLine: boolean) => {
      const each = Array.from({ length: count }, (_, at) => `{name: Choice ${at}}`);
      const list = oneLine
        ? `      choices: [${each.join(", ")}]`
        : `      choices:\n${each.map((choice) => `        - ${choice}`).join("\n")}`;
      await write("trip.md", withChoices(list));
      const parse = spyOn(frontmatter, "parseFrontmatter");
      try {
        const outcome = await change("trip.md", { kind: "type", name: "mood", type: "status" });
        expect(outcome.status).toBe("saved");
        expect((await read("trip.md")).split("group: to-do")).toHaveLength(count + 1);
        // Reading a key alone doesn't take longer for a longer list.
        return parse.mock.calls.filter(([text]) => text.includes("Choice 0")).length;
      } finally {
        parse.mockRestore();
      }
    };
    for (const oneLine of [true, false]) {
      expect(await parses(40, oneLine)).toBe(await parses(2, oneLine));
    }
  });

  test("to a status, is refused when a choice can't be read, with nothing written", async () => {
    for (const [choices, entry] of UNREADABLE) {
      const text = withChoices(`      choices: ${choices}`);
      await write("trip.md", text);
      expect(await change("trip.md", { kind: "type", name: "mood", type: "status" })).toEqual({
        status: "refused",
        reason: "unreadable-choice",
        entry,
      });
      expect(await read("trip.md")).toBe(text);
    }
    const later = withChoices("      choices: [{name: Open}, {name: Shut, group: later}]");
    await write("trip.md", later);
    expect(await change("trip.md", { kind: "type", name: "mood", type: "status" })).toEqual({
      status: "refused",
      reason: "unreadable-choice",
      entry: { place: 1, text: "Shut" },
    });
    expect(await read("trip.md")).toBe(later);
    for (const none of ["      choices: []", "      choices:", "      show: always"]) {
      await write("trip.md", withChoices(none));
      await change("trip.md", { kind: "type", name: "mood", type: "status" });
      expect(await read("trip.md")).toContain("name: Not started");
    }
  });
});

describe("changing a field's choices and where it shows", () => {
  test("writes the choices in order, and refuses ones that can't be read", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "type", name: "budget", type: "multi-choice" });
    await change("trip.md", {
      kind: "choices",
      name: "budget",
      choices: [{ name: "low" }, { name: "high", color: "red" }],
    });
    expect(await read("trip.md")).toContain(
      "    budget: {type: multi-choice, choices: [{name: low}, {name: high, color: red}]}\n",
    );
    for (const choices of [[{ name: "a" }, { name: "a" }], [{ name: "" }]]) {
      expect(await change("trip.md", { kind: "choices", name: "budget", choices })).toEqual({
        status: "refused",
        reason: "choices",
      });
    }
    expect(
      await change("trip.md", { kind: "choices", name: "booked", choices: [{ name: "a" }] }),
    ).toEqual({ status: "refused", reason: "choices" });
  });

  test("is refused when a choice there now can't be read, so it isn't lost", async () => {
    for (const [choices, entry] of UNREADABLE) {
      const text = withChoices(`      choices: ${choices}`);
      await write("trip.md", text);
      for (const sent of [[{ name: "Open" }], []]) {
        expect(await change("trip.md", { kind: "choices", name: "mood", choices: sent })).toEqual({
          status: "refused",
          reason: "unreadable-choice",
          entry,
        });
      }
      expect(await read("trip.md")).toBe(text);
    }
    // A status without a group, or with another word as its group, isn't read either.
    for (const status of ["{name: Shut}", "{name: Shut, group: later}"]) {
      const text = withChoices(`      choices: [{name: Open, group: to-do}, ${status}]`, "status");
      await write("trip.md", text);
      const choices: FieldChoiceInput[] = [{ name: "Open", group: "to-do" }];
      expect(await change("trip.md", { kind: "choices", name: "mood", choices })).toEqual({
        status: "refused",
        reason: "unreadable-choice",
        entry: { place: 1, text: "Shut" },
      });
      expect(await read("trip.md")).toBe(text);
    }
    await write("trip.md", withChoices("      choices:"));
    await change("trip.md", { kind: "choices", name: "mood", choices: [{ name: "Open" }] });
    expect(await read("trip.md")).toContain("choices: [{name: Open}]");
  });

  test("a status needs a group for each, and at least one", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "add", name: "stage", type: "status" });
    for (const choices of [[{ name: "Open" }], []]) {
      expect(await change("trip.md", { kind: "choices", name: "stage", choices })).toEqual({
        status: "refused",
        reason: "choices",
      });
    }
  });

  test("sets Always show or Always hide, and clears it", async () => {
    await write("trip.md", TRIP);
    await change("trip.md", { kind: "show", name: "budget", show: "never" });
    expect(await read("trip.md")).toContain("    budget: {type: number, show: never}\n");
    await change("trip.md", { kind: "show", name: "budget", show: null });
    expect(await read("trip.md")).toBe(TRIP);
  });
});

describe("a change that isn't one", () => {
  test("is refused, with nothing written, when it comes as data from outside", async () => {
    await write("trip.md", TRIP);
    const bad: unknown[] = [
      { kind: "add", name: "x", type: "bogus" },
      { kind: "add", name: "x" },
      { kind: "add", name: "x", type: "text", show: "sometimes" },
      { kind: "add", name: "x", type: "single-choice", choices: "a" },
      { kind: "type", name: "budget", type: "bogus" },
      { kind: "show", name: "budget", show: "sometimes" },
      { kind: "show", name: "budget" },
      { kind: "choices", name: "budget", choices: [{ name: 1 }] },
      { kind: "choices", name: "budget", choices: [{ name: "a", group: 1 }] },
      { kind: "choices", name: "budget", choices: [{ name: "a", color: 1 }] },
      { kind: "rename", name: "budget" },
      { kind: "paint", name: "budget" },
      { kind: "remove" },
      null,
    ];
    for (const made of bad) {
      const request = JSON.parse(
        JSON.stringify({ revision: revisionOf(TRIP), change: made }),
      ) satisfies unknown;
      expect(await changePageField(nest, "trip.md", request)).toEqual({
        status: "refused",
        reason: "bad-change",
      });
    }
    expect(await read("trip.md")).toBe(TRIP);
  });
});

describe("removing the last field and adding another", () => {
  test("writes the new one on its own line", async () => {
    await write(
      "plain.md",
      `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  fields:\n    a: {type: text}\n---\n`,
    );
    await change("plain.md", { kind: "remove", name: "a" });
    await change("plain.md", { kind: "add", name: "b", type: "number" });
    await change("plain.md", { kind: "add", name: "c", type: "date" });
    expect(await read("plain.md")).toBe(
      `---\nnido:\n  schema: nido.page.v1\n  id: ${ID}\n  fields:\n    b: {type: number}\n    c: {type: date}\n---\n`,
    );
  });
});

describe("a page that changed since it was read", () => {
  test("refuses when only the field's definition changed", async () => {
    await write("trip.md", TRIP.replace("budget: {type: number}", "budget: {type: text}"));
    expect(
      await changePageField(nest, "trip.md", {
        revision: revisionOf(TRIP),
        startText: TRIP,
        change: { kind: "show", name: "budget", show: "never" },
      }),
    ).toEqual({ status: "field-changed" });
  });

  test("a read-only page is written only when asked to", async () => {
    await write("trip.md", TRIP);
    await chmod(join(nest, "trip.md"), 0o444);
    const request: PageFieldChangeRequest = {
      revision: revisionOf(TRIP),
      change: { kind: "remove", name: "budget" },
    };
    expect((await changePageField(nest, "trip.md", request)).status).toBe("read-only");
    expect(await read("trip.md")).toBe(TRIP);
    const outcome = await changePageField(nest, "trip.md", { ...request, writeAnyway: true });
    expect(outcome.status).toBe("saved");
  });

  test("asks for the text it was read as, and refuses when the field itself changed", async () => {
    const revision = await write("trip.md", TRIP);
    await write("trip.md", `${TRIP}More.\n`);
    const request: PageFieldChangeRequest = {
      revision,
      change: { kind: "rename", name: "budget", to: "cost" },
    };
    expect(await changePageField(nest, "trip.md", request)).toEqual({
      status: "send-start-text",
    });
    expect((await changePageField(nest, "trip.md", { ...request, startText: TRIP })).status).toBe(
      "saved",
    );
    const now = await read("trip.md");
    await write("trip.md", now.replace("cost: 1200", "cost: 1300"));
    expect(
      await changePageField(nest, "trip.md", {
        revision: revisionOf(now),
        startText: now,
        change: { kind: "remove", name: "cost" },
      }),
    ).toEqual({ status: "field-changed" });
  });
});

test("changes nothing while the folder's page.md can't be read, since it may define the field", async () => {
  await write("trips/page.md", "---\ntitle: [\n---\n");
  await write("trips/lisbon.md", TRIP);
  expect(await change("trips/lisbon.md", { kind: "add", name: "due", type: "date" })).toEqual({
    status: "refused",
    reason: "collection-unreadable",
  });
  expect(await read("trips/lisbon.md")).toBe(TRIP);
});

test("changes no field a Collection cut short may define, so its value stays", async () => {
  // Reusing the same long list of choices makes Core hit the limit before it reads `estimate`.
  const choices = Array.from({ length: 1500 }, (_, at) => `{name: n${at}}`).join(", ");
  const fields = [
    "      early: {type: number}",
    `      c: {type: single-choice, choices: &c [${choices}]}`,
    ...Array.from({ length: 100 }, (_, at) => `      f${at}: {type: single-choice, choices: *c}`),
    "      estimate: {type: number}",
  ];
  const item = `---\nearly: 1\nestimate: 3\nnido:\n  schema: nido.page.v1\n  fields:\n    early: {type: text}\n    estimate: {type: text}\n---\n`;
  await write(
    "tasks/page.md",
    `---\nnido:\n  schema: nido.page.v1\n  collection:\n    fields:\n${fields.join("\n")}\n---\n`,
  );
  await write("tasks/fix.md", item);
  for (const made of [
    { kind: "remove", name: "estimate" },
    { kind: "rename", name: "estimate", to: "hours" },
    { kind: "add", name: "f99", type: "text" },
    { kind: "type", name: "estimate", type: "number" },
  ] satisfies PageFieldChange[]) {
    expect(await change("tasks/fix.md", made)).toEqual({
      status: "refused",
      reason: "collection-unreadable",
    });
  }
  expect(await read("tasks/fix.md")).toBe(item);
  // Core read the Collection definition of `early`, so removing the local definition
  // keeps the value.
  await change("tasks/fix.md", { kind: "remove", name: "early" });
  expect(await read("tasks/fix.md")).toBe(replaced(item, "    early: {type: text}\n", ""));
});

describe("a chat's own fields", () => {
  const CHAT = [
    "---",
    "nido:",
    "  schema: nido.page.v1",
    `  id: ${ID}`,
    "  fields:",
    "    mood: {type: text}",
    "    provider: {type: text}",
    "type: conversation",
    "schema: nido.chat-transcript.v1",
    "provider: nido-chats",
    "mood: calm",
    "---",
    "",
  ].join("\n");

  test("are Chats' to write: none is added, renamed, changed or removed", async () => {
    await write("chat.md", CHAT);
    const changes: PageFieldChange[] = [
      { kind: "add", name: "folder", type: "text" },
      { kind: "rename", name: "mood", to: "archived" },
      { kind: "rename", name: "provider", to: "vendor" },
      { kind: "type", name: "provider", type: "number" },
      { kind: "remove", name: "provider" },
    ];
    for (const made of changes) {
      expect(await change("chat.md", made)).toEqual({ status: "refused", reason: "not-a-field" });
    }
    expect(await read("chat.md")).toBe(CHAT);
  });

  test("don't stop a field with another name, or the same name on a page that isn't a chat", async () => {
    await write("chat.md", CHAT);
    await change("chat.md", { kind: "rename", name: "mood", to: "feeling" });
    expect(await read("chat.md")).toBe(CHAT.replaceAll("mood:", "feeling:"));
    await write("trip.md", TRIP);
    expect((await change("trip.md", { kind: "add", name: "folder", type: "text" })).status).toBe(
      "saved",
    );
    expect(
      (await change("trip.md", { kind: "rename", name: "budget", to: "provider" })).status,
    ).toBe("saved");
  });
});

describe("renaming or deleting a choice", () => {
  const PAGE = [
    "---",
    "title: Trip",
    "stage: Not started # soon",
    "tags: [1.10, home, web]",
    "nido:",
    "  schema: nido.page.v1",
    `  id: ${ID}`,
    "  fields:",
    "    stage:",
    "      type: status",
    "      choices:",
    "        # First",
    "        - {name: Not started, group: to-do, color: gray} # new",
    "        - {name: Done, group: done}",
    "    tags: {type: multi-choice, choices: [{name: 1.10}, {name: home, color: red}, {name: web}]}",
    "    area: {type: single-choice, choices: [{name: Home}]}",
    "    note: {type: text}",
    "---",
    "Body",
    "",
  ].join("\n");
  const made = async (each: PageFieldChange, from = PAGE) => {
    await write("trip.md", from);
    const outcome = await change("trip.md", each);
    const text = await read("trip.md");
    if (outcome.status !== "saved") expect(text).toBe(from);
    return outcome.status === "saved" ? text : outcome;
  };

  test("a renamed one keeps its color, group and place, and the value follows", async () => {
    expect(
      await made({ kind: "rename-choice", name: "stage", choice: "Not started", to: " Planned " }),
    ).toBe(PAGE.replaceAll("Not started", "Planned"));
    expect(await made({ kind: "rename-choice", name: "tags", choice: "home", to: "house" })).toBe(
      PAGE.replaceAll("home", "house"),
    );
    // The page's value is another one.
    expect(await made({ kind: "rename-choice", name: "stage", choice: "Done", to: "Over" })).toBe(
      PAGE.replace("name: Done", "name: Over"),
    );
    expect(await made({ kind: "rename-choice", name: "tags", choice: "web", to: "web" })).toBe(
      PAGE,
    );
  });

  test("a deleted one leaves the value, which goes when nothing is left of it", async () => {
    expect(await made({ kind: "remove-choice", name: "tags", choice: "1.10" })).toBe(
      PAGE.replace("[1.10, ", "[").replace("{name: 1.10}, ", ""),
    );
    expect(await made({ kind: "remove-choice", name: "stage", choice: "Not started" })).toBe(
      PAGE.replace("stage: Not started # soon\n", "").replace(/ +- \{name: Not started.*\n/u, ""),
    );
    const alone = PAGE.replace("[1.10, home, web]", "home");
    expect(await made({ kind: "remove-choice", name: "tags", choice: "home" }, alone)).toBe(
      alone.replace("tags: home\n", "").replace("{name: home, color: red}, ", ""),
    );
    expect(await made({ kind: "remove-choice", name: "area", choice: "Home" })).toBe(
      PAGE.replace(", choices: [{name: Home}]", ""),
    );
  });

  test("is refused, with nothing written, when it can't be", async () => {
    const cases: [PageFieldChange, PageFieldChangeRefusal][] = [
      [{ kind: "rename-choice", name: "stage", choice: "Done", to: "Not started" }, "name-taken"],
      [{ kind: "rename-choice", name: "stage", choice: "Done", to: "  " }, "bad-name"],
      [{ kind: "rename-choice", name: "stage", choice: "Done", to: "a\nb" }, "bad-name"],
      [{ kind: "rename-choice", name: "stage", choice: "Gone", to: "New" }, "no-such-choice"],
      [{ kind: "remove-choice", name: "stage", choice: "Gone" }, "no-such-choice"],
      [{ kind: "rename-choice", name: "note", choice: "a", to: "b" }, "choices"],
      [{ kind: "remove-choice", name: "none", choice: "a" }, "no-such-field"],
    ];
    for (const [each, reason] of cases) {
      expect(await made(each)).toEqual({ status: "refused", reason });
    }
    // A status field keeps at least one status, and one nobody can read doesn't count.
    const one = PAGE.replace("{name: Done, group: done}", "{name: Done, group: later}");
    expect(
      await made({ kind: "remove-choice", name: "stage", choice: "Not started" }, one),
    ).toEqual({ status: "refused", reason: "choices" });
  });
});
