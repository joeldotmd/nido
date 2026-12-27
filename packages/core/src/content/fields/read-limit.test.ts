import { describe, expect, test } from "bun:test";
import { parseFrontmatter } from "../../utils/frontmatter.js";
import { readCollection } from "./collection.js";
import { readPageFields } from "./page-fields.js";

// A YAML alias can use a list again and again, so a page of a few KiB can hold far more than its
// own length. These pages do; each is under the 64 KiB Nido reads of a page.

const REST =
  "The page repeats too much through YAML aliases, so the rest of its fields aren't read.";
const REST_VIEWS =
  "The page repeats too much through YAML aliases, so the rest of its fields and views aren't read.";
const MORE = "The page has more problems than these.";

const names = (count: number) => Array.from({ length: count }, (_, at) => `f${at}`);
const lines = (count: number, line: (name: string) => string) => names(count).map(line).join("\n");
const listOf = (count: number, item: (name: string) => string) =>
  `[${names(count).map(item).join(", ")}]`;

const collection = (text: string) =>
  readCollection(
    parseFrontmatter(`---\nnido:\n  schema: nido.page.v1\n  collection:\n${text}\n---\n`),
  );
const ownFields = (text: string) =>
  readPageFields(
    parseFrontmatter(`---\nf0: a\nnido:\n  schema: nido.page.v1\n  fields:\n${text}\n---\n`),
    null,
  );

/** 600 fields that share the list of choices `choices`. */
const sharing = (type: string, choices: string) =>
  `      c: {type: ${type}, choices: &c ${choices}}\n${lines(600, (name) => `      ${name}: {type: ${type}, choices: *c}`)}`;

const messages = (read: { issues: { message: string }[] } | null) =>
  read?.issues.map((issue) => issue.message) ?? [];
const size = (read: unknown) => JSON.stringify(read).length;

/** More than a page's fields and issues can come to, and far less than its repeats add up to. */
const MOST = 1_000_000;

describe("a page that repeats too much through aliases", () => {
  test("fields that share a few choices are all read", () => {
    const read = collection(`    fields:\n${sharing("single-choice", "[{name: a}, {name: b}]")}`);
    expect(read?.fields).toHaveLength(601);
    expect(read?.issues).toEqual([]);
  });

  test("a long choice, or many, that many fields share stops the read with an issue", () => {
    for (const choices of [
      `[{name: ${"x".repeat(20_000)}}, {name: a}]`,
      `[{name: a, color: ${"x".repeat(20_000)}}]`,
      listOf(1500, (name) => `{name: ${name}}`),
    ]) {
      const read = collection(`    fields:\n${sharing("single-choice", choices)}`);
      expect(read?.fields[0]?.name).toBe("c");
      expect(messages(read)).toEqual([REST_VIEWS]);
      expect(size(read)).toBeLessThan(MOST);
    }
  });

  test("a page's own definitions with a long list of wrong choices are read, up to the limit", () => {
    const read = ownFields(
      sharing(
        "status",
        listOf(1500, () => "a"),
      ),
    );
    expect(read.fields.map((field) => field.name)).toContain("f0");
    expect(messages(read).slice(-2)).toEqual([MORE, REST]);
    expect(size(read)).toBeLessThan(MOST);
  });

  test("many views that share a list of shown fields stop the read", () => {
    const read = collection(
      `    views:\n      - {name: v, layout: list, show: &s ${listOf(8000, () => "b")}}\n${lines(700, (name) => `      - {name: ${name}, layout: list, show: *s}`)}`,
    );
    expect(read?.views[0]?.name).toBe("v");
    expect(messages(read).slice(-2)).toEqual([MORE, REST_VIEWS]);
    expect(size(read)).toBeLessThan(MOST);
  });

  test("many views that share a filter or a sort stop the read", () => {
    const long = "x".repeat(20_000);
    for (const shared of [
      `filter: &s {all: [&c {field: t, is: ${long}}, ${listOf(900, () => "*c").slice(1, -1)}]}`,
      `sort: &s [{field: ${long}}]`,
    ]) {
      const key = shared.slice(0, shared.indexOf(":"));
      const read = collection(
        `    fields:\n      t: {type: text}\n    views:\n      - {name: v, layout: list, ${shared}}\n${lines(600, (name) => `      - {name: ${name}, layout: list, ${key}: *s}`)}`,
      );
      expect(messages(read).at(-1)).toBe(REST_VIEWS);
      expect(size(read)).toBeLessThan(MOST);
    }
  });

  test("a filter part with many keys, used again and again, stops the read", () => {
    // Each part is looked at key by key, as a condition or as a group.
    for (const first of ["all: 1", "field: t"]) {
      const part = `{${first}, ${names(5000).join(", ")}}`;
      const parts = `[&p ${part}, ${listOf(899, () => "*p").slice(1, -1)}]`;
      const read = collection(
        `    fields:\n      t: {type: text}\n    views:\n      - {name: v, layout: list, filter: &s {all: ${parts}}}\n${lines(100, (name) => `      - {name: ${name}, layout: list, filter: *s}`)}`,
      );
      expect(messages(read).at(-1)).toBe(REST_VIEWS);
    }
  });

  test("many multi choice values that share a long list are all read, with some of their issues", () => {
    const read = readPageFields(
      parseFrontmatter(
        `---\nlist: &l ${listOf(5000, (name) => name)}\n${lines(500, (name) => `${name}: *l`)}\nnido:\n  schema: nido.page.v1\n  fields:\n${lines(500, (name) => `    ${name}: {type: multi-choice}`)}\n---\n`,
      ),
      null,
    );
    expect(read.fields).toHaveLength(501);
    expect(read.fields[0]?.value.kind).toBe("choices");
    expect(read.fields[499]?.value).toEqual(read.fields[0]!.value);
    expect(messages(read).at(-1)).toBe(MORE);
  });

  test("a page without aliases is read whole, however much it holds", () => {
    const fields = lines(
      600,
      (name) => `      ${name}: {type: single-choice, choices: [{name: a}, {name: b}, {name: c}]}`,
    );
    const choices = `      long: {type: single-choice, choices: ${listOf(2000, (name) => `{name: ${name}}`)}}`;
    for (const text of [fields, choices]) {
      const read = collection(`    fields:\n${text}`);
      expect(read?.issues).toEqual([]);
      expect(read?.fields).toHaveLength(text === fields ? 600 : 1);
    }
  });

  test("a page longer than any listing reads is read whole too", () => {
    const text = "x".repeat(200_000);
    const read = ownFields(
      `    note: {type: text}\n${lines(12_000, (name) => `    ${name}: {type: number}`)}\nnote: ${text}`,
    );
    expect(read.fields).toHaveLength(12_001);
    expect(read.fields[0]?.value).toEqual({ kind: "text", text });
    expect(messages(read)).toEqual(["`f0` isn't a number."]);
  });
});
