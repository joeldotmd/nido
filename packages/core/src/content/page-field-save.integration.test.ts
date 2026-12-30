import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { createId } from "../utils/id.js";
import { readCollectionAndCut } from "./fields/collection.js";
import { readPageFieldsAt, savePageField, type PageFieldSaveRequest } from "./page-field-save.js";

let nest = "";

beforeEach(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-field-save-"));
});

afterEach(async () => {
  await rm(nest, { recursive: true, force: true });
});

const nidoBlock = (more = "") => `nido:\n  schema: nido.page.v1\n  id: ${createId()}\n${more}`;

const TASKS = `---\n${nidoBlock(
  [
    "  collection:",
    "    fields:",
    "      status: {type: status, choices: [{name: To do, group: to-do}, {name: Done, group: done}]}",
    "      estimate: {type: number}",
    "      tags: {type: multi-choice, choices: [{name: login}, {name: web}]}",
    "",
  ].join("\n"),
)}---\n# Tasks\n`;

const ITEM = "---\ntitle: Fix login   # shown\nstatus: To do\nestimate: 3\n---\n# Fix login\n";

const revisionOf = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

async function write(path: string, text: string) {
  await mkdir(join(nest, path, ".."), { recursive: true });
  await writeFile(join(nest, path), text);
  return revisionOf(text);
}

const read = (path: string) => readFile(join(nest, path), "utf8");

/** Sets `name` on the item as read now. */
async function save(path: string, change: Omit<PageFieldSaveRequest, "revision">) {
  return savePageField(nest, path, { revision: revisionOf(await read(path)), ...change });
}

describe("reading a page's fields by its path", () => {
  test("takes the types of the Collection its folder is, for a file or a folder page", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    await write("tasks/release/page.md", "---\nstatus: Done\n---\n");
    const fields = await readPageFieldsAt(nest, "tasks/fix-login.md");
    expect(fields.revision).toBe(revision);
    expect(fields.fields.map((field) => [field.name, field.value])).toEqual([
      ["status", { kind: "choice", choice: "To do" }],
      ["estimate", { kind: "number", number: 3 }],
      ["tags", { kind: "empty" }],
    ]);
    // The Collection by its folder and title, with the fields it defines.
    expect(fields.collection).toEqual({
      path: "tasks",
      title: "Tasks",
      fields: ["status", "estimate", "tags"],
    });
    const release = await readPageFieldsAt(nest, "tasks/release");
    expect(release.fields[0]).toMatchObject({ name: "status", definition: { type: "status" } });
  });

  test("a page outside a Collection, and the Collection itself, have only their own", async () => {
    await write("tasks/page.md", TASKS);
    await write("notes.md", "---\nstatus: To do\n---\n");
    expect((await readPageFieldsAt(nest, "notes.md")).fields).toEqual([
      { name: "status", definition: null, value: { kind: "written", written: "To do" } },
    ]);
    expect((await readPageFieldsAt(nest, "notes.md")).collection).toBeNull();
    const collection = await readPageFieldsAt(nest, "tasks");
    expect(collection.fields).toEqual([]);
    expect(collection.collection).toBeNull();
  });

  test("a Collection's page.md that is a link or a folder gives no types", async () => {
    const outside = await mkdtemp(join(tmpdir(), "nido-field-outside-"));
    try {
      await writeFile(join(outside, "page.md"), TASKS);
      await mkdir(join(nest, "linked"));
      await symlink(join(outside, "page.md"), join(nest, "linked", "page.md"));
      await write("linked/item.md", "---\nestimate: 3\n---\n");
      await mkdir(join(nest, "odd", "page.md"), { recursive: true });
      await write("odd/item.md", "---\nestimate: 3\n---\n");
      for (const path of ["linked/item.md", "odd/item.md"]) {
        expect((await readPageFieldsAt(nest, path)).fields).toEqual([
          { name: "estimate", definition: null, value: { kind: "written", written: 3 } },
        ]);
        expect((await save(path, { name: "estimate", value: "three" })).status).toBe("saved");
      }
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("reading a page whose frontmatter can't be read", () => {
  test("gives its fields as empty, with an issue that says why", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/broken.md", "---\nestimate: [1\n---\n");
    const read = await readPageFieldsAt(nest, "tasks/broken.md");
    expect(read.fields.every((field) => field.value.kind === "empty")).toBe(true);
    expect(read.issues).toEqual([
      {
        kind: "field",
        name: null,
        message: "The page's frontmatter can't be read, so its fields aren't either.",
      },
    ]);
  });
});

describe("an item of a folder whose page.md can't be read", () => {
  const WHY = "The folder's `page.md` can't be read, so its fields' types aren't known.";

  test("gives no types, with an issue that says why, and saves no value", async () => {
    await write("tasks/fix-login.md", ITEM);
    const broken = TASKS.replace("{type: number}", "[");
    for (const page of [broken, Buffer.from([0x2d, 0xff, 0xfe, 0xfd])]) {
      await writeFile(join(nest, "tasks/page.md"), page);
      const { fields, issues } = await readPageFieldsAt(nest, "tasks/fix-login.md");
      expect(fields.map((field) => field.definition)).toEqual([null, null]);
      expect(issues.map((issue) => issue.message)).toEqual([WHY]);
      expect(await save("tasks/fix-login.md", { name: "estimate", value: "three" })).toEqual({
        status: "refused",
        reason: "collection-unreadable",
      });
      expect(await read("tasks/fix-login.md")).toBe(ITEM);
    }
    // A page that isn't a Collection gives no types without an issue.
    await write("tasks/page.md", "---\ntitle: Tasks\n---\n");
    expect((await readPageFieldsAt(nest, "tasks/fix-login.md")).issues).toEqual([]);
  });
});

describe("an item of a Collection that repeats too much through aliases to be read whole", () => {
  const WHY =
    "The folder's `page.md` repeats too much through YAML aliases, so some of its fields' types aren't known.";
  const names = Array.from({ length: 100 }, (_, at) => `f${at}`);
  /** Put 101 fields between `early` and `late`. All 101 share one list of `count` choices. */
  const collection = (count: number, views = "") =>
    `---\n${nidoBlock(
      [
        "  collection:",
        "    fields:",
        "      early: {type: number}",
        `      c: {type: single-choice, choices: &c [${Array.from({ length: count }, (_, at) => `{name: n${at}}`).join(", ")}]}`,
        ...names.map((name) => `      ${name}: {type: single-choice, choices: *c}`),
        "      late: {type: number}",
        views,
      ].join("\n"),
    )}\n---\n`;

  test("says so, and saves only the fields whose types were read", async () => {
    await write("tasks/page.md", collection(1500));
    await write("tasks/fix-login.md", ITEM);
    const { issues } = await readPageFieldsAt(nest, "tasks/fix-login.md");
    expect(issues.map((issue) => issue.message)).toEqual([WHY]);
    for (const [name, value] of [
      ["late", 7],
      ["late", "abc"],
      ["f99", "n1"],
      ["late", null],
    ] satisfies [string, string | number | null][]) {
      expect(await save("tasks/fix-login.md", { name, value })).toEqual({
        status: "refused",
        reason: "collection-unreadable",
      });
    }
    expect(await read("tasks/fix-login.md")).toBe(ITEM);
    expect(await save("tasks/fix-login.md", { name: "early", value: "abc" })).toEqual({
      status: "refused",
      reason: "doesnt-fit",
    });
    expect(await save("tasks/fix-login.md", { name: "early", value: 7 })).toMatchObject({
      status: "saved",
    });
  });

  test("adds no choice that would keep the Collection from being read whole", async () => {
    const most = collection(200);
    /** `most` with a choice of `length` characters, to come as close to the read limit as needed. */
    const nearly = (length: number) =>
      most.replace(
        "      late: {type: number}\n",
        [
          `      pad: {type: single-choice, choices: [{name: ${"x".repeat(length)}}]}`,
          "      stage: {type: single-choice, choices: [{name: Open}]}",
          "      last: {type: single-choice, choices: [{name: Open}]}",
          "",
        ].join("\n"),
      );
    const isCut = (page: string) => readCollectionAndCut(parseFrontmatter(page)).cut;
    let [whole, cut] = [1, 50_000];
    expect([isCut(nearly(whole)), isCut(nearly(cut))]).toEqual([false, true]);
    while (cut - whole > 1) {
      const middle = Math.floor((whole + cut) / 2);
      if (isCut(nearly(middle))) cut = middle;
      else whole = middle;
    }
    await write("tasks/fix-login.md", ITEM);
    const last = "      last: {type: single-choice, choices: [{name: Open}]}\n";
    const more = `${last}      more: {type: single-choice, choices: [{name: Open}]}\n`;
    // Either choice would make Core stop before the end of `last`, also when it already stops
    // right after it.
    for (const page of [nearly(whole), nearly(whole).replace(last, more)]) {
      await write("tasks/page.md", page);
      for (const name of ["last", "stage"]) {
        expect(await save("tasks/fix-login.md", { name, value: "Blocked" })).toEqual({
          status: "refused",
          reason: "collection-unreadable",
        });
        expect(await read("tasks/page.md")).toBe(page);
        expect(await read("tasks/fix-login.md")).toBe(ITEM);
      }
    }
    expect(await save("tasks/fix-login.md", { name: "last", value: "Open" })).toMatchObject({
      status: "saved",
    });
    // With room for it, the choice is added.
    await write("tasks/page.md", nearly(whole - 100));
    expect(await save("tasks/fix-login.md", { name: "stage", value: "Blocked" })).toMatchObject({
      status: "saved",
      added: ["Blocked"],
    });
  });

  test("saves every field when all were read, also when some views weren't", async () => {
    const shown = Array.from({ length: 8000 }, () => "b").join(", ");
    const views = [
      "    views:",
      `      - {name: v, layout: list, show: &s [${shown}]}`,
      ...names.map((name) => `      - {name: ${name}, layout: list, show: *s}`),
    ].join("\n");
    for (const page of [collection(20), collection(20, views)]) {
      await write("tasks/page.md", page);
      await write("tasks/fix-login.md", ITEM);
      expect((await readPageFieldsAt(nest, "tasks/fix-login.md")).issues).toEqual([]);
      expect(await save("tasks/fix-login.md", { name: "late", value: "abc" })).toEqual({
        status: "refused",
        reason: "doesnt-fit",
      });
      expect(await save("tasks/fix-login.md", { name: "late", value: 7 })).toMatchObject({
        status: "saved",
      });
    }
  });
});

describe("setting a field's value", () => {
  test("changes only its line, and answers the file's new revision", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    const outcome = await save("tasks/fix-login.md", { name: "status", value: "Done" });
    const after = ITEM.replace("status: To do", "status: Done");
    expect(await read("tasks/fix-login.md")).toBe(after);
    expect(outcome).toEqual({
      status: "saved",
      text: after,
      revision: revisionOf(after),
      added: [],
    });
  });

  test("writes a list for a multi choice field, one choice alone included", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    await save("tasks/fix-login.md", { name: "tags", value: "login" });
    expect(await read("tasks/fix-login.md")).toBe(
      ITEM.replace("---\n# Fix", "tags: [login]\n---\n# Fix"),
    );
  });

  test("gives a file with no frontmatter one", async () => {
    await write("notes.md", "# Notes\n");
    await save("notes.md", { name: "due", value: { date: "2027-01-15" } });
    expect(await read("notes.md")).toBe("---\ndue: 2027-01-15\n---\n# Notes\n");
  });

  test("clears a value by removing its line, for no value, empty text or an empty list", async () => {
    await write("tasks/page.md", TASKS);
    for (const value of [null, "", []]) {
      await write("tasks/fix-login.md", `${ITEM.replace("---\n# Fix", "tags: [web]\n---\n# Fix")}`);
      await save("tasks/fix-login.md", { name: "tags", value });
      expect(await read("tasks/fix-login.md")).toBe(ITEM);
    }
  });

  test("saves a value on a page where many fields share a long list by alias", async () => {
    const names = Array.from({ length: 40 }, (_, at) => `f${at}`);
    const list = Array.from({ length: 1000 }, (_, at) => `name${at}`).join(", ");
    const fields = [
      ...names.map((name) => `    ${name}: {type: multi-choice}`),
      "    due: {type: date}",
      "    count: {type: number}",
    ];
    await write(
      "shared.md",
      `---\nlist: &l [${list}]\n${names.map((name) => `${name}: *l`).join("\n")}\ndue: 2027-01-15\ncount: 3\n${nidoBlock(`  fields:\n${fields.join("\n")}\n`)}---\n`,
    );
    expect(await save("shared.md", { name: "due", value: "2027-02-01" })).toMatchObject({
      status: "saved",
    });
    expect(await save("shared.md", { name: "count", value: 4 })).toMatchObject({ status: "saved" });
    expect(await read("shared.md")).toContain("due: 2027-02-01\ncount: 4\n");
  });
});

describe("a value that ends with a full-width space", () => {
  test("is saved as typed, as text, a choice, and one of several choices", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    const words = "東京\u3000";
    for (const [name, value] of [
      ["note", words],
      ["status", words],
      ["tags", ["login", words]],
    ] satisfies [string, string | string[]][]) {
      expect((await save("tasks/fix-login.md", { name, value })).status).toBe("saved");
      expect(parseFrontmatter(await read("tasks/fix-login.md")).data[name]).toEqual(value);
    }
    const { fields } = await readPageFieldsAt(nest, "tasks/fix-login.md");
    expect(fields.find((field) => field.name === "status")).toMatchObject({
      value: { kind: "choice", choice: words },
      definition: { choices: [{ name: "To do" }, { name: "Done" }, { name: words }] },
    });
  });
});

describe("a choice the field doesn't list", () => {
  test("is added to the Collection's field, a status in To do, then the value is saved", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    expect(await save("tasks/fix-login.md", { name: "status", value: "Parked" })).toMatchObject({
      status: "saved",
    });
    expect(
      await save("tasks/fix-login.md", { name: "tags", value: ["login", "ios"] }),
    ).toMatchObject({ status: "saved" });
    expect(await read("tasks/fix-login.md")).toBe(
      ITEM.replace("status: To do", "status: Parked").replace(
        "---\n# Fix",
        "tags: [login, ios]\n---\n# Fix",
      ),
    );
    const tasks = await read("tasks/page.md");
    const fields = await readPageFieldsAt(nest, "tasks/fix-login.md");
    expect(fields.issues).toEqual([]);
    expect(
      fields.fields.map((field) => [
        field.name,
        field.definition?.choices.map((each) => each.name),
      ]),
    ).toEqual([
      ["status", ["To do", "Done", "Parked"]],
      ["estimate", []],
      ["tags", ["login", "web", "ios"]],
    ]);
    expect(fields.fields[0]?.definition?.choices[2]).toMatchObject({ group: "to-do" });
    // Only the two fields' lines changed.
    expect(
      tasks.replace(/\n {6}status:.*\n/u, "\n").replace(/\n {6}tags:[^]*?\n(?= {0,4}\S)/u, "\n"),
    ).toBe(
      TASKS.replace(/\n {6}status:.*\n/u, "\n").replace(/\n {6}tags:[^]*?\n(?= {0,4}\S)/u, "\n"),
    );
  });

  test("is added to the page's own field in the same write as the value", async () => {
    const notes = `---\n${nidoBlock("  fields:\n    size: {type: single-choice, choices: [{name: S}]}\n")}---\n`;
    await write("notes.md", notes);
    expect((await save("notes.md", { name: "size", value: "L" })).status).toBe("saved");
    const fields = await readPageFieldsAt(nest, "notes.md");
    expect(fields.fields).toEqual([
      {
        name: "size",
        definition: expect.objectContaining({
          choices: [expect.objectContaining({ name: "S" }), expect.objectContaining({ name: "L" })],
        }),
        value: { kind: "choice", choice: "L" },
      },
    ]);
  });

  test("goes after the last choice in the list's own style, every other line kept", async () => {
    const tasks = `---\n${nidoBlock(
      [
        "  collection:",
        "    fields:",
        "      status:",
        "        type: status",
        "        # the start",
        "        choices:",
        "          - name: Not started",
        "            group: to-do # first",
        "          - name: Done",
        "            group: done",
        "            color: green",
        "      tags:",
        "        type: multi-choice",
        "        choices:",
        "          - {name: login} # sign in",
        "          - {name: web}",
        "      size:",
        "        type: single-choice",
        "",
      ].join("\n"),
    )}---\n# Tasks\n`;
    await write("tasks/page.md", tasks);
    await write("tasks/fix-login.md", ITEM);
    const changes: Omit<PageFieldSaveRequest, "revision">[] = [
      { name: "status", value: "Blocked" },
      { name: "tags", value: ["ios"] },
      { name: "size", value: "L" },
    ];
    for (const change of changes) {
      expect((await save("tasks/fix-login.md", change)).status).toBe("saved");
    }
    expect(await read("tasks/page.md")).toBe(
      tasks
        .replace(
          "            color: green\n",
          "            color: green\n          - name: Blocked\n            group: to-do\n",
        )
        .replace("          - {name: web}\n", "          - {name: web}\n          - {name: ios}\n")
        .replace(
          "        type: single-choice\n",
          "        type: single-choice\n        choices:\n          - name: L\n",
        ),
    );
  });

  test("goes after the last choice of a page's own field, and its comments are kept", async () => {
    const own =
      "  fields:\n    size:\n      type: single-choice\n      choices:\n        - name: S # small\n";
    const notes = `---\n${nidoBlock(own)}---\n`;
    await write("notes.md", notes);
    expect((await save("notes.md", { name: "size", value: "L" })).status).toBe("saved");
    expect(await read("notes.md")).toBe(
      notes
        .replace("---\nnido:", "---\nsize: L\nnido:")
        .replace("# small\n", "# small\n        - name: L\n"),
    );
  });

  test("a value written outside Nido still reads as it is, and isn't added by another save", async () => {
    await write("tasks/page.md", TASKS);
    const outside = ITEM.replace("status: To do", "status: Parked");
    await write("tasks/fix-login.md", outside);
    const fields = await readPageFieldsAt(nest, "tasks/fix-login.md");
    expect(fields.fields[0]?.value).toEqual({ kind: "choice", choice: "Parked" });
    expect((await save("tasks/fix-login.md", { name: "tags", value: ["web"] })).status).toBe(
      "saved",
    );
    expect(await read("tasks/page.md")).toBe(TASKS);
  });

  test("is named in the saved answer, for a Collection's field or the page's own", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    expect(await save("tasks/fix-login.md", { name: "status", value: "Parked" })).toMatchObject({
      status: "saved",
      added: ["Parked"],
    });
    expect(await save("tasks/fix-login.md", { name: "status", value: "Done" })).toMatchObject({
      status: "saved",
      added: [],
    });
    await write(
      "notes.md",
      `---\n${nidoBlock("  fields:\n    size: {type: single-choice}\n")}---\n`,
    );
    expect(await save("notes.md", { name: "size", value: "L" })).toMatchObject({
      status: "saved",
      added: ["L"],
    });
  });

  test("isn't added, nor the value saved, while a file to write is read-only, named", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    const parked = { name: "status", value: "Parked" };
    await chmod(join(nest, "tasks/page.md"), 0o444);
    expect(await save("tasks/fix-login.md", parked)).toEqual({
      status: "read-only",
      paths: ["tasks/page.md"],
    });
    await chmod(join(nest, "tasks/fix-login.md"), 0o444);
    expect(await save("tasks/fix-login.md", parked)).toEqual({
      status: "read-only",
      paths: ["tasks/fix-login.md", "tasks/page.md"],
    });
    await chmod(join(nest, "tasks/page.md"), 0o644);
    expect(await save("tasks/fix-login.md", parked)).toEqual({
      status: "read-only",
      paths: ["tasks/fix-login.md"],
    });
    // A listed choice asks about the item alone.
    expect(await save("tasks/fix-login.md", { name: "status", value: "Done" })).toEqual({
      status: "read-only",
      paths: ["tasks/fix-login.md"],
    });
    expect(await read("tasks/fix-login.md")).toBe(ITEM);
    expect(await read("tasks/page.md")).toBe(TASKS);
    await chmod(join(nest, "tasks/page.md"), 0o444);
    const anyway = await save("tasks/fix-login.md", { ...parked, writeAnyway: true });
    expect(anyway).toMatchObject({ status: "saved", added: ["Parked"] });
    expect(await read("tasks/page.md")).toContain("Parked");
    expect(await read("tasks/fix-login.md")).toContain("status: Parked");
  });

  test("leaves the choices already there as they were spelled, and their values listed", async () => {
    const version = (choices: string) =>
      `---\n${block}  collection:\n    fields:\n      version: {type: single-choice, choices: [${choices}]}\n---\n`;
    const block = nidoBlock();
    await write("tasks/page.md", version("{name: 1.0}, {name: 1.10}, {name: 007}"));
    await write("tasks/a.md", "---\nversion: 1.10\n---\n");
    await write("tasks/b.md", "Text\n");
    expect((await save("tasks/b.md", { name: "version", value: "2.0" })).status).toBe("saved");
    expect(await read("tasks/page.md")).toBe(
      version("{name: 1.0}, {name: 1.10}, {name: 007}, {name: '2.0'}"),
    );
    expect((await readPageFieldsAt(nest, "tasks/a.md")).issues).toEqual([]);
  });

  test("is refused, with nothing written, when the field's choices aren't a list", async () => {
    for (const choices of ["login, web, ios", "{login: red, web: blue}"]) {
      const tasks = `---\n${nidoBlock(`  collection:\n    fields:\n      tags:\n        type: multi-choice\n        choices: ${choices}\n`)}---\n`;
      await write("tasks/page.md", tasks);
      await write("tasks/a.md", "Text\n");
      expect(await save("tasks/a.md", { name: "tags", value: ["android"] })).toEqual({
        status: "refused",
        reason: "value",
      });
      expect(await read("tasks/page.md")).toBe(tasks);
      expect(await read("tasks/a.md")).toBe("Text\n");
    }
  });

  /**
   * The file system, changing the item to `text` once, or deleting it for null, as soon as `file`
   * is read or replaced.
   */
  function changingItem(when: "read" | "replaced", file: string, text: string | null) {
    let changed = false;
    const change = async (path: string, event: "read" | "replaced") => {
      if (changed || event !== when || path !== join(nest, file)) return;
      changed = true;
      const item = join(nest, "tasks/fix-login.md");
      if (text === null) await rm(item);
      else await writeFile(item, text);
    };
    return {
      ...nodeFileSystem,
      readBytes: async (path: string) => {
        const bytes = await nodeFileSystem.readBytes(path);
        await change(path, "read");
        return bytes;
      },
      rename: async (from: string, to: string) => {
        await nodeFileSystem.rename(from, to);
        await change(to, "replaced");
      },
    };
  }

  test("is still named when the page changes in between and the save tries again", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    const other = ITEM.replace("estimate: 3", "estimate: 4");
    const request = { revision, name: "status", value: "Parked" };
    const during = () => changingItem("replaced", "tasks/page.md", other);
    expect(await savePageField(nest, "tasks/fix-login.md", request, { fs: during() })).toEqual({
      status: "send-start-text",
      added: ["Parked"],
    });
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    expect(
      await savePageField(
        nest,
        "tasks/fix-login.md",
        { ...request, startText: ITEM },
        { fs: during() },
      ),
    ).toMatchObject({ status: "saved", added: ["Parked"] });
    expect(await read("tasks/fix-login.md")).toBe(other.replace("To do", "Parked"));
  });

  test("is named too when the field itself changed after the choice was added", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    const fs = changingItem("replaced", "tasks/page.md", ITEM.replace("To do", "Done"));
    const request = { revision, startText: ITEM, name: "status", value: "Parked" };
    expect(await savePageField(nest, "tasks/fix-login.md", request, { fs })).toEqual({
      status: "field-changed",
      added: ["Parked"],
    });
  });

  test("isn't added when the page is gone by then, which is told as for any missing page", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    const fs = changingItem("read", "tasks/page.md", null);
    const request = { revision, name: "status", value: "Parked" };
    await expect(savePageField(nest, "tasks/fix-login.md", request, { fs })).rejects.toMatchObject({
      code: "not-found",
    });
    await expect(savePageField(nest, "tasks/fix-login.md", request)).rejects.toMatchObject({
      code: "not-found",
    });
    expect(await read("tasks/page.md")).toBe(TASKS);
  });

  test("isn't added, nor the value saved, when the page can't be opened by then", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    let reads = 0;
    const fs = {
      ...nodeFileSystem,
      readBytes: async (path: string) => {
        if (path === join(nest, "tasks/fix-login.md") && ++reads > 1) {
          throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
        }
        return nodeFileSystem.readBytes(path);
      },
    };
    const request = { revision, name: "status", value: "Parked" };
    await expect(savePageField(nest, "tasks/fix-login.md", request, { fs })).rejects.toMatchObject({
      code: "EACCES",
    });
    expect(await read("tasks/page.md")).toBe(TASKS);
    expect(await read("tasks/fix-login.md")).toBe(ITEM);
  });

  test("is added for a page that starts with a BOM, which stays", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", `\uFEFF${ITEM}`);
    expect(await save("tasks/fix-login.md", { name: "status", value: "Parked" })).toMatchObject({
      status: "saved",
      added: ["Parked"],
    });
    expect(await read("tasks/page.md")).toContain("Parked");
    expect(await read("tasks/fix-login.md")).toBe(`\uFEFF${ITEM.replace("To do", "Parked")}`);
  });

  test("isn't added when the page's own field changed since it was read", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    const fs = changingItem("read", "tasks/page.md", ITEM.replace("To do", "Done"));
    const request = { revision, startText: ITEM, name: "status", value: "Parked" };
    expect(await savePageField(nest, "tasks/fix-login.md", request, { fs })).toEqual({
      status: "field-changed",
      added: [],
    });
    expect(await read("tasks/page.md")).toBe(TASKS);
  });
});

// A chat's transcript as Chats writes it, with a field set on it.
const CHAT = [
  "---",
  nidoBlock().trimEnd(),
  "type: conversation",
  "schema: nido.chat-transcript.v1",
  "conversation_id: 0194f1a2-6b10-7aa2-8c44-1f0e9d2b7c55",
  "provider: nido-chats",
  'title: "Plan the trip"',
  "created: 2027-01-15T09:00:00.000Z",
  'folder: "Trips"',
  "Due date: 2027-01-20",
  "---",
  "",
  "## Ana",
  "",
].join("\n");

describe("a chat's fields", () => {
  test("are the ones set on it, not Chats' own", async () => {
    await write("Chats/2027/plan.md", CHAT);
    const fields = await readPageFieldsAt(nest, "Chats/2027/plan.md");
    expect(fields.fields.map((field) => field.name)).toEqual(["Due date"]);
    expect(fields.issues).toEqual([]);
  });

  test("can be set and cleared, while Chats' own are refused, set or cleared", async () => {
    await write("Chats/2027/plan.md", CHAT);
    for (const name of ["provider", "archived", "conversation_id", "folder", "type", "schema"]) {
      for (const value of [true, null]) {
        expect(await save("Chats/2027/plan.md", { name, value })).toEqual({
          status: "refused",
          reason: "not-a-field",
        });
      }
    }
    expect(await read("Chats/2027/plan.md")).toBe(CHAT);
    expect((await save("Chats/2027/plan.md", { name: "Due date", value: null })).status).toBe(
      "saved",
    );
    expect((await save("Chats/2027/plan.md", { name: "status", value: "Done" })).status).toBe(
      "saved",
    );
    expect(await read("Chats/2027/plan.md")).toBe(
      CHAT.replace("Due date: 2027-01-20\n", "").replace("---\nnido:", "---\nstatus: Done\nnido:"),
    );
  });

  test("a page that isn't a chat may have fields named as Chats' are", async () => {
    await write("notes.md", "---\ntitle: Notes\nprovider: me\n---\n");
    expect((await readPageFieldsAt(nest, "notes.md")).fields.map((field) => field.name)).toEqual([
      "provider",
    ]);
    expect((await save("notes.md", { name: "provider", value: "you" })).status).toBe("saved");
  });
});

describe("the next kinds of field", () => {
  const EVENTS = `---\n${nidoBlock(
    [
      "  collection:",
      "    fields:",
      "      starts: {type: date-time}",
      "      due: {type: date}",
      "      trip: {type: date-range}",
      "      contact: {type: email}",
      "      phone: {type: phone}",
      "",
    ].join("\n"),
  )}---\n`;

  test("are written as given, without quotes, and read back as their kind", async () => {
    await write("events/page.md", EVENTS);
    await write("events/launch.md", "# Launch\n");
    const set: [string, string][] = [
      ["starts", "2027-01-15T14:30:00"],
      ["due", "2027-01-20"],
      ["trip", "2027-01-15/2027-01-20"],
      ["contact", "ana@example.com"],
      ["phone", "+15550100"],
    ];
    for (const [name, value] of set) {
      expect((await save("events/launch.md", { name, value })).status).toBe("saved");
    }
    expect(await read("events/launch.md")).toBe(
      [
        "---",
        "starts: 2027-01-15T14:30:00",
        "due: 2027-01-20",
        "trip: 2027-01-15/2027-01-20",
        "contact: ana@example.com",
        "phone: '+15550100'",
        "---",
        "# Launch",
        "",
      ].join("\n"),
    );
    const fields = await readPageFieldsAt(nest, "events/launch.md");
    expect(fields.issues).toEqual([]);
    expect(fields.fields.map((field) => field.value.kind)).toEqual([
      "date-time",
      "date",
      "date-range",
      "email",
      "phone",
    ]);
  });

  test("a date range with only a start is written without quotes too", async () => {
    await write("events/page.md", EVENTS);
    for (const start of ["2027-01-15", "2027-01-15T14:30:00", "2027-01-15 14:30"]) {
      await write("events/launch.md", "# Launch\n");
      expect((await save("events/launch.md", { name: "trip", value: start })).status).toBe("saved");
      expect(await read("events/launch.md")).toBe(`---\ntrip: ${start}\n---\n# Launch\n`);
      const { fields } = await readPageFieldsAt(nest, "events/launch.md");
      expect(fields.find((field) => field.name === "trip")?.value).toEqual({
        kind: "date-range",
        start,
        end: null,
      });
    }
  });

  test("refuse a value that isn't one, and write nothing", async () => {
    await write("events/page.md", EVENTS);
    await write("events/launch.md", "# Launch\n");
    for (const [name, value] of [
      ["starts", "2027-01-15"],
      ["trip", "2027-01-20/2027-01-15"],
      ["contact", "ana"],
      ["phone", "call me"],
    ]) {
      expect(await save("events/launch.md", { name: name!, value: value! })).toEqual({
        status: "refused",
        reason: "doesnt-fit",
      });
    }
    expect(await read("events/launch.md")).toBe("# Launch\n");
  });
});

describe("a file that changed since it was read", () => {
  test("asks for the text it was read as, then keeps the other change", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    await write("tasks/fix-login.md", `${ITEM}\nMore.\n`);
    const request: PageFieldSaveRequest = { revision, name: "estimate", value: 5 };
    expect(await savePageField(nest, "tasks/fix-login.md", request)).toEqual({
      status: "send-start-text",
      added: [],
    });
    const outcome = await savePageField(nest, "tasks/fix-login.md", {
      ...request,
      startText: ITEM,
    });
    expect(outcome.status).toBe("saved");
    expect(await read("tasks/fix-login.md")).toBe(
      `${ITEM.replace("estimate: 3", "estimate: 5")}\nMore.\n`,
    );
  });

  test("refuses when the field itself changed, or the text sent isn't the one read", async () => {
    await write("tasks/page.md", TASKS);
    const revision = await write("tasks/fix-login.md", ITEM);
    const changed = ITEM.replace("estimate: 3", "estimate: 4");
    await write("tasks/fix-login.md", changed);
    const request: PageFieldSaveRequest = { revision, name: "estimate", value: 5 };
    expect(
      await savePageField(nest, "tasks/fix-login.md", { ...request, startText: ITEM }),
    ).toEqual({ status: "field-changed", added: [] });
    expect(
      await savePageField(nest, "tasks/fix-login.md", { ...request, startText: "other" }),
    ).toEqual({ status: "start-text-mismatch" });
    expect(await read("tasks/fix-login.md")).toBe(changed);
  });
});

describe("refusing a value", () => {
  test("that doesn't fit the field's type, and the title or Nido's own block", async () => {
    await write("tasks/page.md", TASKS);
    await write("tasks/fix-login.md", ITEM);
    expect(await save("tasks/fix-login.md", { name: "estimate", value: "three" })).toEqual({
      status: "refused",
      reason: "doesnt-fit",
    });
    for (const name of ["title", "nido"]) {
      expect(await save("tasks/fix-login.md", { name, value: "x" })).toEqual({
        status: "refused",
        reason: "not-a-field",
      });
    }
    expect(await read("tasks/fix-login.md")).toBe(ITEM);
  });

  test("a new field named `__proto__` is written, and checked against its type", async () => {
    await write(
      "tasks/page.md",
      TASKS.replace("      estimate:", "      __proto__: {type: number}\n      estimate:"),
    );
    await write("tasks/fix-login.md", ITEM);
    expect(await save("tasks/fix-login.md", { name: "__proto__", value: "abc" })).toEqual({
      status: "refused",
      reason: "doesnt-fit",
    });
    expect((await save("tasks/fix-login.md", { name: "__proto__", value: 5 })).status).toBe(
      "saved",
    );
    expect(await read("tasks/fix-login.md")).toBe(
      ITEM.replace("---\n# Fix", "__proto__: 5\n---\n# Fix"),
    );
  });

  test("in frontmatter the careful writer can't change, with its reason", async () => {
    await write("notes.md", "---\ntitle: [a\n---\n");
    expect(await save("notes.md", { name: "status", value: "x" })).toEqual({
      status: "refused",
      reason: "unreadable",
    });
  });
});
