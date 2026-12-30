import { expect, test } from "bun:test";
import { createKeptUndos } from "./kept-undos.js";
import { MOVE_PREVIEW_LIMIT, MOVE_PREVIEW_MAX_AGE_MS } from "./move-previews.js";

const failed = (id: string) => ({
  id,
  state: "failed" as const,
  error: { code: "changed", message: "Sentence." },
});

test("keeps running undos and expires results after 1h", () => {
  let now = 0;
  const undos = createKeptUndos(() => now);
  const undo = undos.start("nest", "id");
  now = MOVE_PREVIEW_MAX_AGE_MS * 2;
  expect(undos.get("nest", "id")).toBe(undo);

  undos.end(undo, failed("id"));
  now += MOVE_PREVIEW_MAX_AGE_MS - 1;
  expect(undos.get("nest", "id")?.ended?.answer).toEqual(failed("id"));
  expect(undos.get("other", "id")).toBeUndefined();
  now += 1;
  expect(undos.get("nest", "id")).toBeUndefined();
});

test("drops the oldest result at the limit and keeps running undos", () => {
  const undos = createKeptUndos(() => 0);
  const running = undos.start("nest", "running");
  for (let index = 0; index <= MOVE_PREVIEW_LIMIT; index += 1) {
    undos.end(undos.start("nest", `${index}`), failed(`${index}`));
  }
  expect(undos.get("nest", "0")).toBeUndefined();
  expect(undos.get("nest", "1")).toBeDefined();
  expect(undos.get("nest", "running")).toBe(running);
});

test("remembers request IDs after results expire and checks the API start time before rejecting late requests", () => {
  let now = 0;
  const undos = createKeptUndos(() => now);
  undos.end(undos.start("nest", "arrived"), failed("arrived"));
  now = MOVE_PREVIEW_MAX_AGE_MS * 2;
  expect(undos.get("nest", "arrived")).toBeUndefined();
  expect(undos.turnAway("arrived", 1)).toBe(false);

  expect(undos.turnAway("never", now)).toBe(false);
  expect(undos.isTurnedAway("never")).toBe(false);
  expect(undos.turnAway("never", now - 1)).toBe(true);
  expect(undos.isTurnedAway("never")).toBe(true);
});
