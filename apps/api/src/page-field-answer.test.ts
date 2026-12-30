import { describe, expect, test } from "bun:test";
import type { FieldDefinition, PageField, PageFieldsAt } from "@nido/core";
import { pageFieldsAnswer } from "./page-field-answer.js";

const field = (name: string, written: unknown, definition: FieldDefinition | null = null) =>
  ({ name, definition, value: { kind: "written", written } }) satisfies PageField;

const page = (fields: PageField[], messages: string[] = []): PageFieldsAt => ({
  revision: "r1",
  fields,
  collection: null,
  issues: messages.map((message) => ({ kind: "field", name: null, message })),
});

const answered = (...fields: PageField[]) => pageFieldsAnswer(page(fields));

/** Allow extra room above 1,048,576 characters for the field names. */
const MOST = 1_300_000;

// YAML gives the same list, map or text again for each alias of it, so these share theirs the same
// way.
describe("pageFieldsAnswer", () => {
  test("keeps a page's fields and issues as Core reads them", () => {
    const shared = ["x", 2, true, null, { b: ["y"] }];
    const number: FieldDefinition = { name: "size", type: "number", choices: [], show: null };
    const read = page(
      [
        { name: "size", definition: number, value: { kind: "number", number: 2 } },
        { name: "none", definition: number, value: { kind: "empty" } },
        field("tags", { a: shared, c: shared, d: [shared, shared] }),
        field(
          "long",
          Array.from({ length: 50_000 }, (_, at) => at),
        ),
      ],
      ["size isn't a number."],
    );
    expect(pageFieldsAnswer(read)).toEqual({ ...read, cut: false });
  });

  test("has one limit for all fields, for texts as for lists", () => {
    const text = "x".repeat(10_000);
    const repeated = Array(1000).fill(text);
    const numbers = Array(1000).fill(-1.2345678901234567e-300);
    for (const written of [repeated, text, numbers]) {
      const answer = answered(...Array.from({ length: 2000 }, (_, at) => field(`f${at}`, written)));
      expect(JSON.stringify(answer).length).toBeLessThan(MOST);
      expect(answer.fields).toHaveLength(2000);
      expect(answer.cut).toBe(true);
    }
  });

  test("counts definitions and issues too", () => {
    const long: FieldDefinition = {
      name: "size",
      type: "single-choice",
      choices: Array.from({ length: 100 }, () => ({
        name: "x".repeat(1000),
        group: null,
        color: null,
      })),
      show: null,
    };
    const defined = answered(...Array.from({ length: 200 }, (_, at) => field(`f${at}`, 1, long)));
    expect(JSON.stringify(defined).length).toBeLessThan(MOST);
    expect(defined.fields[0]?.definition).toEqual(long);
    expect(defined.fields.at(-1)?.definition).toBeNull();
    expect(defined.cut).toBe(true);

    const issues = pageFieldsAnswer(page([], Array(200).fill("x".repeat(10_000))));
    expect(JSON.stringify(issues).length).toBeLessThan(MOST);
    expect(issues.cut).toBe(true);
  });

  test("says when a null isn't the file's own", () => {
    const itself: unknown[] = ["a"];
    itself.push(itself);
    for (const [written, shown] of [
      [itself, ["a", null]],
      [
        [1, Number.NEGATIVE_INFINITY],
        [1, null],
      ],
      [Number.NaN, null],
    ]) {
      const answer = answered(field("a", written));
      expect(answer.fields[0]?.value).toEqual({ kind: "written", written: shown });
      expect(answer.cut).toBe(true);
    }
    expect(answered(field("a", [1, null])).cut).toBe(false);
  });
});
