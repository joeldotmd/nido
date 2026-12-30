import { expect, test } from "bun:test";
import {
  createMovePreviews,
  MOVE_PREVIEW_LIMIT,
  MOVE_PREVIEW_MAX_AGE_MS,
} from "./move-previews.js";

const preview = (id: string, nestId = "nest") => ({
  id,
  operation: "move" as const,
  nestId,
  from: "a",
  to: "b",
});

test("keeps the newest previews only", () => {
  const previews = createMovePreviews(() => 0);
  for (let index = 0; index <= MOVE_PREVIEW_LIMIT; index += 1) previews.add(preview(`${index}`));
  expect(previews.get("nest", "0")).toBeUndefined();
  expect(previews.get("nest", "1")).toBeDefined();
  expect(previews.get("nest", `${MOVE_PREVIEW_LIMIT}`)).toBeDefined();
});

test("forgets a preview after an hour", () => {
  let now = 0;
  const previews = createMovePreviews(() => now);
  previews.add(preview("old"));
  now = 1;
  previews.add(preview("new"));
  now = MOVE_PREVIEW_MAX_AGE_MS - 1;
  expect(previews.get("nest", "old")).toBeDefined();
  now = MOVE_PREVIEW_MAX_AGE_MS;
  expect(previews.get("nest", "old")).toBeUndefined();
  expect(previews.get("nest", "new")).toBeDefined();
});

test("gives a preview only under its own Nest", () => {
  const previews = createMovePreviews();
  previews.add(preview("id", "one"));
  expect(previews.get("two", "id")).toBeUndefined();
  expect(previews.get("one", "id")).toBeDefined();
});

test("never drops a move that's running, and keeps one that ended as long again", () => {
  let now = 0;
  const previews = createMovePreviews(() => now);
  const running = previews.add(preview("running"));
  running.run = {};
  for (let index = 0; index < MOVE_PREVIEW_LIMIT; index += 1) previews.add(preview(`${index}`));
  now = MOVE_PREVIEW_MAX_AGE_MS * 2;
  expect(previews.get("nest", "running")).toBe(running);
  expect(previews.get("nest", "0")).toBeUndefined();

  running.run = { error: new Error("stopped") };
  previews.renew(running);
  now += MOVE_PREVIEW_MAX_AGE_MS - 1;
  expect(previews.get("nest", "running")).toBe(running);
  now += 1;
  expect(previews.get("nest", "running")).toBeUndefined();
});
