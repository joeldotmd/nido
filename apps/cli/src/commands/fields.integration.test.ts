import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readPageFieldsAt, type PageFieldSaveOutcome } from "@nido/core";
import { configureCliColor } from "../ui/style.js";
import { runFieldsCommand, runSetCommand, runUnsetCommand } from "./fields.js";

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
      priority:
        type: single-choice
        choices: [{name: Low}, {name: Medium}, {name: High}]
      tags:
        type: multi-choice
        choices: [{name: login}, {name: web}]
      points: {type: number}
      urgent: {type: checkbox}
      due: {type: date}
      note: {type: text}
---
# Tasks
`;

const FIX_LOGIN = `---
title: Fix login
status: In progress
tags: [login]
points: 3
---
Text.
`;

const FILES: Record<string, string> = {
  ".nido/nest.json": "{}\n",
  "Tasks/page.md": COLLECTION,
  "Tasks/fix-login.md": FIX_LOGIN,
  "Tasks/odd.md": "---\npoints: lots\n---\n",
  "notes.md": "---\nbudget: 400\n---\n",
  "Tasks/broken.md": "---\npoints: [1\n---\n",
  "Tasks/odd-text.md": '---\nnote: |\n  one\n  two\ntags: ["a\\e[31mb"]\n---\n',
  "Tasks/odd-status.md": '---\nstatus: "Par\\e[31mked\\nnext"\n---\n',
  "empty.md": "Just text.\n",
  "plain.txt": "not a page\n",
};

let nest = "";

beforeEach(async () => {
  configureCliColor("never");
  nest = await mkdtemp(join(tmpdir(), "nido-cli-fields-"));
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(nest, path)), { recursive: true });
    await writeFile(join(nest, path), text);
  }
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

/** Runs `run` with output captured, from `cwd` in the Nest. */
async function captured(run: (deps: CommandDeps) => Promise<boolean>, cwd = nest) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await run({
    cwd,
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
  });
  return { ok, out, err };
}

type CommandDeps = {
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
};

const text = (path: string) => readFile(join(nest, path), "utf8");

async function valueOf(path: string, name: string) {
  const read = await readPageFieldsAt(nest, path);
  return read.fields.find((field) => field.name === name)?.value;
}

describe("nido fields", () => {
  test("lists a page's fields with their values and types, from a relative path", async () => {
    const run = await captured(
      (deps) => runFieldsCommand("fix-login.md", deps),
      join(nest, "Tasks"),
    );
    expect(run).toEqual({
      ok: true,
      out: [
        "status    In progress (Status)",
        "priority  Empty (Single choice)",
        "tags      login (Multi choice)",
        "points    3 (Number)",
        "urgent    Empty (Checkbox)",
        "due       Empty (Date)",
        "note      Empty (Text)",
      ],
      err: [],
    });
  });

  test("shows a field with no type as written, and a value that doesn't fit with its issue", async () => {
    expect((await captured((deps) => runFieldsCommand("notes.md", deps))).out).toEqual([
      "budget  400",
    ]);
    const odd = await captured((deps) => runFieldsCommand("Tasks/odd.md", deps));
    expect(odd.ok).toBe(true);
    expect(odd.out).toContain("points    lots (Number)");
    expect(odd.err).toHaveLength(1);
    expect(odd.err[0]).toContain("points");
  });

  test("warns when a page's frontmatter can't be read, rather than show it empty", async () => {
    const broken = await captured((deps) => runFieldsCommand("Tasks/broken.md", deps));
    expect(broken.ok).toBe(true);
    expect(broken.err).toEqual([
      "The page's frontmatter can't be read, so its fields aren't either.",
    ]);
  });

  test("shows each value on one line, with no control characters", async () => {
    const odd = await captured((deps) => runFieldsCommand("Tasks/odd-text.md", deps));
    expect(odd.out).toContain("note      one two (Text)");
    expect(odd.out).toContain("tags      a [31mb (Multi choice)");
    expect(odd.out.join("\n")).not.toContain("\u001b");
  });

  test("shows a map or list as JSON, cut when it's very long", async () => {
    const lists = Array.from(
      { length: 30 },
      (_, at) => `l${at + 1}: &l${at + 1} [*l${at}, *l${at}]`,
    );
    const page = [
      "---",
      "size: {width: 2, sides: [a, true, null]}",
      "self: &self {again: *self}",
      "l0: &l0 [a, a]",
      ...lists,
      "---\n",
    ].join("\n");
    await writeFile(join(nest, "alias.md"), page);
    const { ok, out } = await captured((deps) => runFieldsCommand("alias.md", deps));
    expect(ok).toBe(true);
    const shown = (name: string) =>
      out
        .find((line) => line.startsWith(`${name} `))
        ?.slice(name.length)
        .trim() ?? "";
    expect(shown("size")).toBe('{"width":2,"sides":["a",true,null]}');
    expect(shown("l1")).toBe('[["a","a"],["a","a"]]');
    for (const name of ["self", "l30"]) {
      expect(shown(name)).toHaveLength(2001);
      expect(shown(name).endsWith("…")).toBe(true);
    }
  });

  test("keeps a warning on one line, with no control characters", async () => {
    const odd = await captured((deps) => runFieldsCommand("Tasks/odd-status.md", deps));
    expect(odd.err).toHaveLength(1);
    expect(odd.err[0]).toContain("Par [31mked next");
    expect(odd.err[0]).not.toMatch(/[\u0000-\u001f]/);
  });

  test("says when a page has none, and refuses what isn't a page", async () => {
    expect(await captured((deps) => runFieldsCommand("empty.md", deps))).toEqual({
      ok: true,
      out: ["No fields."],
      err: [],
    });
    expect(await captured((deps) => runFieldsCommand("plain.txt", deps))).toEqual({
      ok: false,
      out: [],
      err: ["Unable to read `plain.txt`: it isn't a page."],
    });
    expect((await captured((deps) => runFieldsCommand("missing.md", deps))).err).toEqual([
      "Unable to read `missing.md`: it doesn't exist.",
    ]);
  });
});

describe("dates and times, date ranges, emails and phones", () => {
  test("are set and listed with their types", async () => {
    await mkdir(join(nest, "Events"));
    await writeFile(
      join(nest, "Events/page.md"),
      [
        "---",
        "nido:",
        "  schema: nido.page.v1",
        "  collection:",
        "    fields:",
        "      starts: {type: date-time}",
        "      trip: {type: date-range}",
        "      contact: {type: email}",
        "      phone: {type: phone}",
        "---",
        "",
      ].join("\n"),
    );
    await writeFile(join(nest, "Events/launch.md"), "# Launch\n");
    const set: [string, string][] = [
      ["starts", "2027-01-15T14:30"],
      ["trip", "2027-01-15/2027-01-20"],
      ["contact", "ana@example.com"],
      ["phone", "+1 555 0100"],
    ];
    for (const [name, value] of set) {
      expect(
        (await captured((deps) => runSetCommand("Events/launch.md", name, [value], deps))).ok,
      ).toBe(true);
    }
    expect(await captured((deps) => runFieldsCommand("Events/launch.md", deps))).toEqual({
      ok: true,
      out: [
        "starts   2027-01-15T14:30 (Date and time)",
        "trip     2027-01-15/2027-01-20 (Date range)",
        "contact  ana@example.com (Email)",
        "phone    +1 555 0100 (Phone)",
      ],
      err: [],
    });
    await writeFile(join(nest, "Events/launch.md"), "---\ntrip: 2027-01-15\n---\n");
    expect((await captured((deps) => runFieldsCommand("Events/launch.md", deps))).out[1]).toBe(
      "trip     2027-01-15 (Date range)",
    );
  });
});

describe("nido set", () => {
  test("sets a value as its field's type, and changes nothing else", async () => {
    const set = (name: string, values: string[]) =>
      captured((deps) => runSetCommand("Tasks/fix-login.md", name, values, deps));
    expect(await set("status", ["Done"])).toEqual({
      ok: true,
      out: ["Set `status` to Done in `Tasks/fix-login.md`."],
      err: [],
    });
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN.replace("In progress", "Done"));

    expect((await set("points", ["5"])).ok).toBe(true);
    expect((await set("urgent", ["true"])).ok).toBe(true);
    expect((await set("due", ["2027-01-20"])).ok).toBe(true);
    expect((await set("note", ["Call the bank first"])).ok).toBe(true);
    expect((await set("tags", ["login", "web"])).out).toEqual([
      "Set `tags` to login, web in `Tasks/fix-login.md`.",
    ]);
    expect(await valueOf("Tasks/fix-login.md", "points")).toEqual({ kind: "number", number: 5 });
    expect(await valueOf("Tasks/fix-login.md", "urgent")).toEqual({
      kind: "checkbox",
      checked: true,
    });
    expect(await valueOf("Tasks/fix-login.md", "due")).toEqual({
      kind: "date",
      date: "2027-01-20",
    });
    expect(await valueOf("Tasks/fix-login.md", "note")).toEqual({
      kind: "text",
      text: "Call the bank first",
    });
    expect(await valueOf("Tasks/fix-login.md", "tags")).toEqual({
      kind: "choices",
      choices: ["login", "web"],
    });
  });

  test("adds a choice its field doesn't list, then sets the value", async () => {
    const set = (name: string, values: string[]) =>
      captured((deps) => runSetCommand("Tasks/fix-login.md", name, values, deps));
    expect((await set("priority", ["Urgent"])).out).toEqual([
      "Set `priority` to Urgent in `Tasks/fix-login.md`. Added Urgent to its choices.",
    ]);
    expect((await set("tags", ["login", "mobile", "web", "ios"])).out).toEqual([
      "Set `tags` to login, mobile, web, ios in `Tasks/fix-login.md`. Added mobile and ios to its choices.",
    ]);
    expect((await set("tags", ["a", "b", "c"])).out).toEqual([
      "Set `tags` to a, b, c in `Tasks/fix-login.md`. Added a, b, and c to its choices.",
    ]);
    expect((await set("tags", ["login", "mobile", "web", "ios"])).ok).toBe(true);
    // A choice it lists now isn't added again.
    expect((await set("priority", ["Urgent"])).out).toEqual([
      "Set `priority` to Urgent in `Tasks/fix-login.md`.",
    ]);
    expect(await valueOf("Tasks/fix-login.md", "priority")).toEqual({
      kind: "choice",
      choice: "Urgent",
    });
    expect(await valueOf("Tasks/fix-login.md", "tags")).toEqual({
      kind: "choices",
      choices: ["login", "mobile", "web", "ios"],
    });
    const collection = await text("Tasks/page.md");
    expect(collection).toContain("Urgent");
    expect(collection).toContain("mobile");
  });

  test("names the choices it added when the page changed before the value was saved", async () => {
    const refusal =
      "Unable to set `tags` in `Tasks/fix-login.md`: the page changed while it was being saved. Run the command again.";
    const cases: [PageFieldSaveOutcome, string][] = [
      [{ status: "send-start-text", added: ["Dne"] }, `${refusal} Added Dne to its choices.`],
      [
        { status: "field-changed", added: ["a", "b", "c"] },
        `${refusal} Added a, b, and c to its choices.`,
      ],
      [{ status: "field-changed", added: [] }, refusal],
      [{ status: "changed-again" }, refusal],
    ];
    for (const [outcome, message] of cases) {
      const run = await captured((deps) =>
        runSetCommand("Tasks/fix-login.md", "tags", ["Dne"], {
          ...deps,
          save: async () => outcome,
        }),
      );
      expect(run).toEqual({ ok: false, out: [], err: [message] });
    }
  });

  test("names the read-only files a save would write, and writes neither", async () => {
    const set = (name: string, values: string[]) =>
      captured((deps) => runSetCommand("fix-login.md", name, values, deps), join(nest, "Tasks"));
    await chmod(join(nest, "Tasks/page.md"), 0o444);
    expect(await set("priority", ["Urgent"])).toEqual({
      ok: false,
      out: [],
      err: ["Unable to set `priority` in `fix-login.md`: `page.md` is read-only."],
    });
    await chmod(join(nest, "Tasks/fix-login.md"), 0o444);
    expect((await set("priority", ["Urgent"])).err).toEqual([
      "Unable to set `priority` in `fix-login.md`: `fix-login.md` and `page.md` are read-only.",
    ]);
    expect((await set("points", ["5"])).err).toEqual([
      "Unable to set `points` in `fix-login.md`: `fix-login.md` is read-only.",
    ]);
    await chmod(join(nest, "Tasks/page.md"), 0o644);
    await chmod(join(nest, "Tasks/fix-login.md"), 0o644);
    expect(await text("Tasks/page.md")).toBe(COLLECTION);
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });

  test("refuses a value that doesn't fit, with the reason, and writes nothing", async () => {
    const cases: [string, string[], string][] = [
      ["points", ["lots"], "“lots” isn't a number."],
      ["urgent", ["maybe"], "“maybe” isn't true or false."],
      ["due", ["tomorrow"], "“tomorrow” isn't a date as 2027-01-15."],
      ["status", ["In", "progress"], "it takes one value. Put a value with spaces in quotes."],
      ["title", ["New"], "`title` is the page's title, not a field."],
      ["nido", ["x"], "`nido` is Nido's own block, not a field."],
    ];
    for (const [name, values, reason] of cases) {
      expect(
        await captured((deps) => runSetCommand("Tasks/fix-login.md", name, values, deps)),
      ).toEqual({
        ok: false,
        out: [],
        err: [`Unable to set \`${name}\` in \`Tasks/fix-login.md\`: ${reason}`],
      });
    }
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });

  test("refuses while the folder's page can't be read, since the field's type isn't known", async () => {
    await writeFile(join(nest, "Tasks/page.md"), "---\ntitle: [\n---\n");
    const run = await captured((deps) =>
      runSetCommand("Tasks/fix-login.md", "points", ["5"], deps),
    );
    expect(run).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to set `points` in `Tasks/fix-login.md`: the folder's `page.md` can't be read in full, so the field's type isn't known.",
      ],
    });
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });

  test("refuses one of Chats' own fields on a chat, saying it's the chat's", async () => {
    const chat = [
      "---",
      "type: chat",
      "schema: nido.chat-transcript.v1",
      "title: Plan",
      "created: 2026-12-01T10:00:00Z",
      "archived: true",
      "---",
      "",
      "Hello.",
      "",
    ].join("\n");
    await writeFile(join(nest, "plan-chat.md"), chat);
    expect(
      await captured((deps) => runSetCommand("plan-chat.md", "archived", ["no"], deps)),
    ).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to set `archived` in `plan-chat.md`: `archived` is the chat's own, kept by Chats, not a field.",
      ],
    });
    expect(await captured((deps) => runUnsetCommand("plan-chat.md", "created", deps))).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to unset `created` in `plan-chat.md`: `created` is the chat's own, kept by Chats, not a field.",
      ],
    });
    expect(await text("plan-chat.md")).toBe(chat);
  });

  test("refuses an empty value or name, pointing to unset", async () => {
    expect(
      await captured((deps) => runSetCommand("Tasks/fix-login.md", "status", [""], deps)),
    ).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to set `status` in `Tasks/fix-login.md`: an empty value clears it. Run `nido unset` with the same page and field instead.",
      ],
    });
    expect(await captured((deps) => runSetCommand("Tasks/fix-login.md", "", ["x"], deps))).toEqual({
      ok: false,
      out: [],
      err: ["Unable to set a field in `Tasks/fix-login.md`: it needs a name."],
    });
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });

  test("says the value as saved, on one line", async () => {
    const set = (name: string, values: string[]) =>
      captured((deps) => runSetCommand("Tasks/fix-login.md", name, values, deps));
    expect((await set("points", [" 7 "])).out).toEqual([
      "Set `points` to 7 in `Tasks/fix-login.md`.",
    ]);
    expect((await set("note", ["first\nsecond"])).out).toEqual([
      "Set `note` to first second in `Tasks/fix-login.md`.",
    ]);
  });

  test("sets a field with no type as text, and adds a new one", async () => {
    expect((await captured((deps) => runSetCommand("notes.md", "area", ["Alfama"], deps))).ok).toBe(
      true,
    );
    expect(await valueOf("notes.md", "area")).toEqual({ kind: "written", written: "Alfama" });
    expect(await text("notes.md")).toContain("budget: 400\n");
  });

  test("keeps the kind of value a field with no type has", async () => {
    const before = [
      "draft: true",
      "budget: 400",
      "when: 2027-02-02",
      "at: 2027-02-02T10:00",
      "trip: 2027-02-02/2027-02-05",
      "aliases: [plan, notes]",
      "owner: {name: Ana}",
      "scores: [1, 2]",
      "area: Alfama",
    ];
    const page = (lines: string[]) => `---\n${lines.join("\n")}\n---\nText.\n`;
    const set = (name: string, values: string[]) =>
      captured((deps) => runSetCommand("kinds.md", name, values, deps));
    const cases: [string, string[], string][] = [
      ["draft", ["false"], "draft: false"],
      ["budget", ["500"], "budget: 500"],
      ["when", ["2027-03-03"], "when: 2027-03-03"],
      ["when", ["2027-03-03T09:30"], "when: 2027-03-03T09:30"],
      ["at", ["2027-03-03T09:30"], "at: 2027-03-03T09:30"],
      ["trip", ["2027-03-03/2027-03-04"], "trip: 2027-03-03/2027-03-04"],
      ["aliases", ["plan"], "aliases: [plan]"],
      ["aliases", ["plan", "draft"], "aliases: [plan, draft]"],
      ["area", ["Baixa"], "area: Baixa"],
    ];
    for (const [name, values, line] of cases) {
      await writeFile(join(nest, "kinds.md"), page(before));
      expect((await set(name, values)).ok).toBe(true);
      expect(await text("kinds.md")).toBe(
        page(before.map((old) => (old.startsWith(`${name}:`) ? line : old))),
      );
    }
    await writeFile(join(nest, "kinds.md"), page(before));
    const refused: [string, string, string][] = [
      ["draft", "maybe", "“maybe” isn't true or false."],
      ["budget", "lots", "“lots” isn't a number."],
      ["when", "tomorrow", "“tomorrow” isn't a date as 2027-01-15."],
      ["owner", "Bo", "it holds a list or a map that can't be set here."],
      ["scores", "3", "it holds a list or a map that can't be set here."],
    ];
    for (const [name, value, reason] of refused) {
      expect(await set(name, [value])).toEqual({
        ok: false,
        out: [],
        err: [`Unable to set \`${name}\` in \`kinds.md\`: ${reason}`],
      });
    }
    expect(await text("kinds.md")).toBe(page(before));
  });

  test("refuses a number that would change when saved, in a field with no type", async () => {
    const page = "---\nversion: 1.9\nzip: 501\nid: 1234\nphone: 5551234567\n---\n";
    await writeFile(join(nest, "numbers.md"), page);
    const set = (path: string, name: string, value: string) =>
      captured((deps) => runSetCommand(path, name, [value], deps));
    const cases: [string, string, string][] = [
      ["version", "1.10", "1.1"],
      ["zip", "00601", "601"],
      ["id", "987654321098765432", "987654321098765400"],
      ["phone", "+15559876543", "15559876543"],
    ];
    for (const [name, value, saved] of cases) {
      expect(await set("numbers.md", name, value)).toEqual({
        ok: false,
        out: [],
        err: [
          `Unable to set \`${name}\` in \`numbers.md\`: “${value}” would be saved as ${saved}. To save it as text, unset the field first.`,
        ],
      });
    }
    expect(await text("numbers.md")).toBe(page);
    expect((await set("numbers.md", "version", "-2.5")).ok).toBe(true);
    expect(await text("numbers.md")).toBe(page.replace("1.9", "-2.5"));
    // A field typed as Number takes any way of writing one.
    expect((await set("Tasks/fix-login.md", "points", "05.0")).out).toEqual([
      "Set `points` to 5 in `Tasks/fix-login.md`.",
    ]);
  });

  test("leaves out spaces around a value, empty values and repeated choices", async () => {
    const set = (name: string, values: string[]) =>
      captured((deps) => runSetCommand("Tasks/fix-login.md", name, values, deps));
    expect((await set("status", [" Done "])).out).toEqual([
      "Set `status` to Done in `Tasks/fix-login.md`.",
    ]);
    expect((await set("tags", ["login", " login", "", "web"])).out).toEqual([
      "Set `tags` to login, web in `Tasks/fix-login.md`.",
    ]);
    expect(await valueOf("Tasks/fix-login.md", "tags")).toEqual({
      kind: "choices",
      choices: ["login", "web"],
    });
    expect(await text("Tasks/fix-login.md")).toContain("tags: [login, web]\n");
    // No choice was added.
    expect(await text("Tasks/page.md")).toBe(COLLECTION);
    const saved = await text("Tasks/fix-login.md");
    expect(await set("note", ["  "])).toEqual({
      ok: false,
      out: [],
      err: [
        "Unable to set `note` in `Tasks/fix-login.md`: an empty value clears it. Run `nido unset` with the same page and field instead.",
      ],
    });
    expect(await text("Tasks/fix-login.md")).toBe(saved);
  });

  test("refuses what isn't a page", async () => {
    expect(await captured((deps) => runSetCommand("plain.txt", "status", ["Done"], deps))).toEqual({
      ok: false,
      out: [],
      err: ["Unable to set `status` in `plain.txt`: it isn't a page."],
    });
  });
});

describe("nido unset", () => {
  test("removes a field's value, and says when it had none", async () => {
    expect(await captured((deps) => runUnsetCommand("Tasks/fix-login.md", "points", deps))).toEqual(
      { ok: true, out: ["Removed `points` from `Tasks/fix-login.md`."], err: [] },
    );
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN.replace("points: 3\n", ""));
    expect(await captured((deps) => runUnsetCommand("Tasks/fix-login.md", "points", deps))).toEqual(
      { ok: true, out: ["`points` has no value in `Tasks/fix-login.md`."], err: [] },
    );
  });

  test("refuses the title", async () => {
    expect(
      (await captured((deps) => runUnsetCommand("Tasks/fix-login.md", "title", deps))).err,
    ).toEqual([
      "Unable to unset `title` in `Tasks/fix-login.md`: `title` is the page's title, not a field.",
    ]);
    expect(await text("Tasks/fix-login.md")).toBe(FIX_LOGIN);
  });
});
