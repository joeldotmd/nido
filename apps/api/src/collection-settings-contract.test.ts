import { describe, expect, test } from "bun:test";
import type * as Contract from "@nido/core/fields-contract";
import type { CollectionAnswer } from "./collection-answer.js";
import type { CollectionChangeAnswer } from "./collection-settings-routes.js";
import type { PageFieldsAnswer } from "./page-field-answer.js";

/**
 * True when `A` and `B` are the same type, else false, which fails the type check below. Stricter
 * than each accepting the other's values: an optional key on one side only counts as a difference.
 */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** A key-by-key copy of each type in `T`, so an intersection compares as one object. */
type Flat<T> = T extends unknown ? { [K in keyof T]: T[K] } : never;

const same: [
  Same<Flat<CollectionChangeAnswer>, Contract.CollectionChangeOutcome>,
  Same<CollectionAnswer, Contract.CollectionAnswer>,
  Same<PageFieldsAnswer, Contract.PageFieldsAnswer>,
] = [true, true, true];

describe("the fields contract", () => {
  test("writes out a Collection change's answer as the route sends it", () => {
    expect(same[0]).toBe(true);
  });

  test("writes out a view's answer as the route sends it", () => {
    expect(same[1]).toBe(true);
  });

  test("writes out a page's fields as the route sends them", () => {
    expect(same[2]).toBe(true);
  });
});
