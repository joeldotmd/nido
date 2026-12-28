import { describe, expect, test } from "bun:test";
import type { CollectionItem, CollectionView, FieldDefinition, PageField } from "@nido/core";
import { collectionAnswer, type CollectionAnswerItem } from "./collection-answer.js";

/** An item with `fields`, and the issues with `messages`. */
function item(fields: PageField[], messages: string[] = []): CollectionItem {
  return {
    path: "Trip/a.md",
    name: "a.md",
    id: null,
    representation: "standalone-markdown",
    title: "A",
    fields,
    issues: messages.map((message) => ({ kind: "field", name: null, message })),
  };
}

const writtenField = (name: string, written: unknown): PageField => ({
  name,
  definition: null,
  value: { kind: "written", written },
});

/** `page` as the answer has it, in a Collection that defines `shared`. */
function answeredItem(page: CollectionItem, shared: FieldDefinition[] = []): CollectionAnswerItem {
  const view: CollectionView = {
    name: "All",
    layout: "table",
    filter: null,
    sort: [],
    group: null,
    show: [],
  };
  const answer = collectionAnswer({
    collection: { fields: shared, views: [view], issues: [] },
    views: [view],
    view,
    run: {
      items: [page],
      group: null,
      needsGroupField: false,
      dates: null,
      needsDateField: false,
    },
    issues: [],
  });
  return answer.run.items[0]!;
}

/** What `written` is in the answer. */
function answered(written: unknown): unknown {
  const value = answeredItem(item([writtenField("a", written)])).fields[0]?.value;
  return value?.kind === "written" ? value.written : undefined;
}

const size = (value: CollectionAnswerItem) => JSON.stringify(value).length;

/** Allow extra room above 1,048,576 characters for the item path and field names. */
const MOST = 1_300_000;

// YAML gives the same list, map or text again for each alias of it, so these share theirs the same
// way.
describe("collectionAnswer", () => {
  test("keeps a value as it's written, and one an alias uses again", () => {
    const shared = ["x", 2, true, null, { b: ["y"] }];
    expect(answered({ a: shared, c: shared, d: [shared, shared] })).toEqual({
      a: ["x", 2, true, null, { b: ["y"] }],
      c: ["x", 2, true, null, { b: ["y"] }],
      d: [
        ["x", 2, true, null, { b: ["y"] }],
        ["x", 2, true, null, { b: ["y"] }],
      ],
    });
  });

  test("gives null where a list or a map holds itself", () => {
    const tags: unknown[] = ["a"];
    tags.push(tags);
    const map: Record<string, unknown> = { name: "b" };
    map.inner = [map];
    expect(answered({ tags, map })).toEqual({
      tags: ["a", null],
      map: { name: "b", inner: [null] },
    });
  });

  test("keeps all that fits in the 64 KiB read of a page", () => {
    const list = Array.from({ length: 32_000 }, () => 1);
    const fields = [writtenField("list", list), writtenField("text", "x".repeat(65_536))];
    const typed: PageField = {
      name: "size",
      definition: { name: "size", type: "number", choices: [], show: null },
      value: { kind: "number", number: 2 },
    };
    const page = item([...fields, typed], ["An issue."]);
    const answer = answeredItem(page);
    expect(answer.issues).toEqual(page.issues);
    expect(answer.fields.map((field) => field.value)).toEqual(page.fields.map((f) => f.value));
    expect(answer.fields.at(-1)?.definition).toEqual(typed.definition ?? undefined);
  });

  test("keeps a gallery's card when the fields go past the limit, and counts it", () => {
    const card = { picture: "Trip/lake.jpg", text: null };
    const huge = item([writtenField("a", "x".repeat(2_000_000))]);
    expect(answeredItem({ ...huge, card })).toMatchObject({ card, cut: true });
    expect(answeredItem(item([]))).not.toHaveProperty("card");
    // The field fits on its own. Adding the text preview puts the item over the limit.
    const nearly = item([writtenField("a", "x".repeat(1_048_570))]);
    expect(answeredItem(nearly).cut).toBe(false);
    const words = { picture: null, text: "w".repeat(300) };
    expect(answeredItem({ ...nearly, card: words })).toMatchObject({ card: words, cut: true });
  });

  test("stops lists that repeat lists", () => {
    // Ten times as many values at each level: 10^12 in all.
    let level: unknown[] = Array(10).fill("x");
    for (let at = 1; at < 12; at++) level = Array(10).fill(level);
    expect(size(answeredItem(item([writtenField("a", level)])))).toBeLessThan(MOST);
  });

  test("stops a list that repeats a long text", () => {
    const line = Array(99).fill("x".repeat(30_000));
    const all = Array(101).fill(line);
    expect(size(answeredItem(item([writtenField("a", all)])))).toBeLessThan(MOST);
  });

  test("stops many fields that use the same list or text", () => {
    const list = Array(1000).fill("x");
    const text = "x".repeat(30_000);
    for (const written of [list, text]) {
      const fields = Array.from({ length: 3000 }, (_, at) => writtenField(`f${at}`, written));
      expect(size(answeredItem(item(fields)))).toBeLessThan(MOST);
    }
  });

  test("stops typed fields, their definitions and issues that repeat a long text", () => {
    const text = "x".repeat(30_000);
    const definition = (name: string): FieldDefinition => ({
      name,
      type: "text",
      choices: [],
      show: null,
    });
    const choices = [{ name: text, group: null, color: null }];
    const names = Array.from({ length: 1000 }, (_, at) => `f${at}`);
    const typed = names.map((name): PageField => ({
      name,
      definition: definition(name),
      value: { kind: "text", text },
    }));
    const defined = names.map((name): PageField => ({
      name,
      definition: { name, type: "single-choice", choices, show: null },
      value: { kind: "empty" },
    }));
    expect(size(answeredItem(item(typed)))).toBeLessThan(MOST);
    expect(size(answeredItem(item(defined)))).toBeLessThan(MOST);
    expect(size(answeredItem(item([], Array(1000).fill(text))))).toBeLessThan(MOST);
  });

  test("stops a list of long numbers, or of long keys, that many fields use", () => {
    const numbers = Array(1000).fill(-1.2345678901234567e-300);
    const keys = Object.fromEntries(
      Array.from({ length: 100 }, (_, at) => [`${"k".repeat(200)}${at}`, 1]),
    );
    const breaks = "\u0007".repeat(1000);
    for (const written of [numbers, keys, breaks]) {
      const fields = Array.from({ length: 2000 }, (_, at) => writtenField(`f${at}`, written));
      const answer = answeredItem(item(fields));
      expect(size(answer)).toBeLessThan(MOST);
      expect(answer.cut).toBe(true);
    }
  });

  test("says when it left something out of an item, and only then", () => {
    const cut = (...fields: PageField[]) => answeredItem(item(fields)).cut;
    expect(cut()).toBe(false);
    // A null in the file is a value the API kept.
    expect(cut(writtenField("a", [null, "x"]))).toBe(false);
    expect(cut(writtenField("a", "x".repeat(1_000_000)))).toBe(false);
    expect(cut(writtenField("a", "x".repeat(1_100_000)))).toBe(true);
    const itself: unknown[] = ["a"];
    itself.push(itself);
    expect(cut(writtenField("a", itself))).toBe(true);
    // JSON has no Infinity or NaN, so the API answers null for them.
    for (const number of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      const answer = answeredItem(item([writtenField("a", [1, number])]));
      expect(answer.fields[0]?.value).toEqual({ kind: "written", written: [1, null] });
      expect(answer.cut).toBe(true);
    }
    // Omitting even one issue sets `cut`.
    expect(answeredItem(item([], ["x".repeat(1_100_000)])).cut).toBe(true);
  });

  test("only names a field the Collection defines", () => {
    const shared: FieldDefinition = { name: "size", type: "number", choices: [], show: null };
    const own: FieldDefinition = { name: "nights", type: "number", choices: [], show: null };
    const value = { kind: "number", number: 2 } as const;
    const page = item([
      { name: "size", definition: shared, value },
      { name: "nights", definition: own, value },
      { name: "note", definition: null, value: { kind: "written", written: "Hi" } },
    ]);
    expect(answeredItem(page, [shared]).fields).toEqual([
      { name: "size", value },
      { name: "nights", definition: own, value },
      { name: "note", value: { kind: "written", written: "Hi" } },
    ]);
  });
});
