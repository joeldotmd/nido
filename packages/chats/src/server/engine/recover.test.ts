import { expect, test } from "bun:test";
import type { ChatsEvent, TimelineItem } from "../../contract";
import type { TranscriptTurn } from "../transcript/format";
import { arrivedRows, newerList, stoppedAt, withOpenTurn } from "./recover";

const turnId = "019af000-0000-7000-8000-000000000001";
const thread = "CONV-0123456789abcdef01234567";
const at = "2026-12-07T10:00:00.000Z";

/** A turn a stopped engine left with its message and one step in the transcript. */
const turn: TranscriptTurn = {
  record: {
    id: turnId,
    parent: null,
    agent: "claude-code",
    adapterVersion: null,
    model: null,
    effort: null,
    mode: null,
    status: "interrupted",
    startedAt: at,
    endedAt: null,
    stopReason: null,
    context: null,
    cost: null,
    files: [],
    editOf: null,
  },
  agentName: "Claude Code",
  rows: [
    { kind: "message", text: "Do the tests pass?" },
    { kind: "step", title: "Read answer.ts" },
  ],
};

let seq = 0;
const item = (item: TimelineItem): ChatsEvent => ({ thread, seq: ++seq, type: "item", item });
const text = (itemId: string, append: string): ChatsEvent => ({
  thread,
  seq: ++seq,
  type: "text",
  itemId,
  append,
});
const step = (place: number, title: string, status: "running" | "finished") =>
  item({
    id: `${turnId}:${place}`,
    turnId,
    kind: "step",
    stepKind: "execute",
    title,
    status,
    startedAt: at,
    endedAt: null,
  });

test("the rows only the live events hold come after the transcript's, in their places", () => {
  const events = [
    // Already in the transcript.
    step(1, "Read answer.ts", "finished"),
    item({
      id: `${turnId}:thinking-1`,
      turnId,
      kind: "thinking",
      text: "",
      startedAt: at,
      endedAt: null,
    }),
    text(`${turnId}:thinking-1`, "Run them."),
    step(2, "bun test", "running"),
    step(2, "bun test", "finished"),
    item({
      id: `${turnId}:3`,
      turnId,
      kind: "record",
      answer: "allow-once",
      title: "Edit answer.ts",
      endedTurn: false,
    }),
    item({ id: `${turnId}:4`, turnId, kind: "reply-text", text: "" }),
    text(`${turnId}:4`, "The tests "),
    text(`${turnId}:4`, "pass."),
  ];

  expect(arrivedRows(turn, events)).toEqual([
    { kind: "step", title: "Ran bun test" },
    { kind: "record", answer: "allow-once", title: "Edit answer.ts", endedTurn: false },
    { kind: "reply-text", text: "The tests pass." },
  ]);
});

test("recovers the latest unsaved list and the rows that follow it", () => {
  const list = (status: "in-progress" | "completed") =>
    item({ id: `${turnId}:2`, turnId, kind: "plan", entries: [{ text: "Run the tests", status }] });
  const events = [list("in-progress"), step(3, "bun test", "finished"), list("completed")];

  expect(arrivedRows(turn, events)).toEqual([
    { kind: "plan", entries: [{ text: "Run the tests", status: "completed" }] },
    { kind: "step", title: "Ran bun test" },
  ]);
  // The list needs a new row, so there is no existing row to update.
  expect(newerList(turn, events)).toBeNull();
});

test("updates an existing list from events without adding a duplicate row", () => {
  const written: TranscriptTurn = {
    ...turn,
    rows: [
      ...turn.rows,
      { kind: "plan", entries: [{ text: "Run the tests", status: "in-progress" }] },
    ],
  };
  const done = item({
    id: `${turnId}:2`,
    turnId,
    kind: "plan",
    entries: [{ text: "Run the tests", status: "completed" }],
  });

  expect(newerList(written, [done])).toEqual([{ text: "Run the tests", status: "completed" }]);
  expect(arrivedRows(written, [done])).toEqual([]);
});

test("no live events add no rows", () => {
  expect(arrivedRows(turn, [])).toEqual([]);
});

test("only a last turn with no end marker runs again", () => {
  const head = {
    id: thread,
    title: "Tests",
    folder: "~/code",
    createdAt: at,
    archived: false,
  };
  expect(withOpenTurn({ head, turns: [turn] }).turns[0]?.record.status).toBe("running");

  const ended = { ...turn, record: { ...turn.record, endedAt: at } };
  expect(withOpenTurn({ head, turns: [ended] }).turns[0]?.record.status).toBe("interrupted");
  expect(withOpenTurn({ head, turns: [turn, ended] }).turns[0]?.record.status).toBe("interrupted");
});

test("a cut-off turn ends no earlier than it started and no later than now", () => {
  expect(stoppedAt(at, new Date("2026-12-07T10:00:30.000Z"))).toBe("2026-12-07T10:00:30.000Z");
  expect(stoppedAt(at, new Date("2026-12-07T09:00:00.000Z"))).toBe(at);
  expect(stoppedAt(at, null)).toBe(at);

  const started = new Date(Date.now() - 60_000).toISOString();
  const before = Date.now();
  const ended = Date.parse(stoppedAt(started, new Date(before + 3_600_000)));
  expect(ended).toBeGreaterThanOrEqual(before);
  expect(ended).toBeLessThanOrEqual(Date.now());
});
