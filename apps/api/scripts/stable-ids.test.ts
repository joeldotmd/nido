import { expect, test } from "bun:test";
import { stableIds } from "./stable-ids.js";

const chat = "CONV-6aadd69a1be4f1dd1510cd48";
const turn = "01a25c0c-60bd-70c7-9bc5-fb12f5a15cfb";
const request = "9b2f3c1e-4d5a-4b6c-8d7e-0f1a2b3c4d5e";
const commit = "de7c5200b913e43586ba7338577045f274691c0b";

test("numbers each ID by where it first appears, keeping its kind's shape", () => {
  const text = JSON.stringify({ chat, turn, item: `${turn}:3`, request, commit, again: chat });
  expect(JSON.parse(stableIds(text))).toEqual({
    chat: "CONV-000000000000000000000001",
    turn: "00000000-0000-7000-8000-000000000001",
    item: "00000000-0000-7000-8000-000000000001:3",
    request: "00000000-0000-4000-8000-000000000002",
    commit: "0000000000000000000000000000000000000001",
    again: "CONV-000000000000000000000001",
  });
});

test("records the same text whatever IDs the run made", () => {
  const first = `${chat} ${turn} ${commit}`;
  const second = `CONV-${"f".repeat(24)} 01a25c0d-0000-7aaa-a000-000000000000 ${"e".repeat(40)}`;
  expect(stableIds(first)).toBe(stableIds(second));
});

test("leaves the IDs it's told to keep", () => {
  const nest = "01900000-0000-7000-8000-000000000001";
  expect(stableIds(`${nest} ${turn}`, new Set([nest]))).toBe(
    `${nest} 00000000-0000-7000-8000-000000000001`,
  );
});
