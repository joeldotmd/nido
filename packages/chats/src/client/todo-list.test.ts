import { describe, expect, test } from "bun:test";
import type { TimelineItem, TurnRecord } from "../contract";
import {
  currentEntry,
  liveTodoList,
  placeTodoLists,
  todoHeading,
  todoWindow,
  type TodoEntry,
} from "./todo-list";

const first = "0193a3f0-1c2b-7d4e-8f90-123456789abc";
const second = "0193a3f0-1c2b-7d4e-8f90-123456789abd";
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, seconds)).toISOString();

function turn(id: string, endedAt: string | null): TurnRecord {
  return {
    id,
    parent: null,
    agent: "claude-code",
    adapterVersion: null,
    model: null,
    effort: null,
    mode: null,
    status: endedAt === null ? "running" : "finished",
    startedAt: at(0),
    endedAt,
    stopReason: null,
    context: null,
    cost: null,
    checkpointBefore: null,
    checkpointAfter: null,
    files: [],
    agentFiles: [],
    editOf: null,
  };
}

/** A list of `count` entries, the first `done` completed and the next in progress. */
const entries = (count: number, done: number): TodoEntry[] =>
  Array.from({ length: count }, (_, place) => ({
    text: `Step ${place + 1}`,
    status: place < done ? "completed" : place === done ? "in-progress" : "pending",
  }));

const message = (turnId: string): TimelineItem => ({
  id: `${turnId}:0`,
  turnId,
  kind: "message",
  text: "Fix total().",
  sentAt: at(0),
});
const text = (turnId: string, place: number): TimelineItem => ({
  id: `${turnId}:${place}`,
  turnId,
  kind: "reply-text",
  text: `Note ${place}`,
});
const list = (turnId: string, listed: TodoEntry[] = entries(4, 2)): TimelineItem => ({
  id: `${turnId}:plan`,
  turnId,
  kind: "plan",
  entries: listed,
});
const ids = (items: readonly TimelineItem[]) => items.map(({ id }) => id);

describe("currentEntry", () => {
  test("is the entry in progress", () => {
    expect(currentEntry(entries(4, 2))).toBe(2);
  });
  test("is the first still to do when none is in progress", () => {
    expect(
      currentEntry([
        { text: "a", status: "completed" },
        { text: "b", status: "pending" },
        { text: "c", status: "pending" },
      ]),
    ).toBe(1);
  });
  test("is the last when every entry is done", () => {
    expect(currentEntry(entries(3, 3))).toBe(2);
  });
});

describe("todoHeading", () => {
  test("counts the completed steps", () => {
    expect(todoHeading(entries(4, 2))).toBe("2 of 4 steps completed");
    expect(todoHeading(entries(1, 0))).toBe("0 of 1 step completed");
  });
});

describe("todoWindow", () => {
  test("shows every step in lists of five or fewer", () => {
    expect(todoWindow(entries(5, 4))).toEqual({
      start: 0,
      shown: entries(5, 4),
      before: 0,
      doneBefore: true,
    });
  });
  test("shows 5 around the current step: two before it, the rest after", () => {
    const window = todoWindow(entries(9, 3));
    expect(window.start).toBe(1);
    expect(window.shown.map(({ text }) => text)).toEqual([
      "Step 2",
      "Step 3",
      "Step 4",
      "Step 5",
      "Step 6",
    ]);
    expect(window).toMatchObject({ before: 1, doneBefore: true });
  });
  test("starts at the top near the start, and ends at the bottom near the end", () => {
    expect(todoWindow(entries(9, 0)).start).toBe(0);
    expect(todoWindow(entries(9, 8)).start).toBe(4);
    expect(todoWindow(entries(9, 9))).toMatchObject({ start: 4, before: 4, doneBefore: true });
  });
  test("says when a step before the window isn't done", () => {
    const listed = entries(9, 6).with(0, { text: "Step 1", status: "pending" });
    expect(todoWindow(listed)).toMatchObject({ before: 4, doneBefore: false });
  });
});

describe("liveTodoList", () => {
  test("is the running reply's list", () => {
    const items = [message(first), list(first), message(second), list(second)];
    expect(liveTodoList(items, [turn(first, at(5)), turn(second, null)])?.id).toBe(
      `${second}:plan`,
    );
  });
  test("is null once the reply ends, or while its list is empty or not yet sent", () => {
    expect(liveTodoList([message(first), list(first)], [turn(first, at(5))])).toBeNull();
    expect(liveTodoList([message(first), list(first, [])], [turn(first, null)])).toBeNull();
    expect(liveTodoList([message(first)], [turn(first, null)])).toBeNull();
  });
});

describe("placeTodoLists", () => {
  // The agent wrote its list after its first note, then wrote more.
  const items = [
    message(first),
    text(first, 1),
    list(first),
    text(first, 2),
    message(second),
    text(second, 1),
    list(second),
    text(second, 2),
  ];
  const ended = [turn(first, at(5)), turn(second, at(9))];
  const running = [turn(first, at(5)), turn(second, null)];

  test("in-reply: each list at the end of its reply", () => {
    expect(ids(placeTodoLists(items, running, "in-reply"))).toEqual([
      `${first}:0`,
      `${first}:1`,
      `${first}:2`,
      `${first}:plan`,
      `${second}:0`,
      `${second}:1`,
      `${second}:2`,
      `${second}:plan`,
    ]);
  });
  test("above-message-box: omits the active list until the reply ends", () => {
    expect(ids(placeTodoLists(items, running, "above-message-box"))).toEqual([
      `${first}:0`,
      `${first}:1`,
      `${first}:2`,
      `${first}:plan`,
      `${second}:0`,
      `${second}:1`,
      `${second}:2`,
    ]);
    expect(ids(placeTodoLists(items, ended, "above-message-box"))).toEqual(
      ids(placeTodoLists(items, ended, "in-reply")),
    );
  });
  test("reply-and-strip: each list where the agent first wrote it", () => {
    expect(ids(placeTodoLists(items, running, "reply-and-strip"))).toEqual(ids(items));
  });
  test("leaves out a list with no entries", () => {
    expect(ids(placeTodoLists([message(first), list(first, [])], ended, "in-reply"))).toEqual([
      `${first}:0`,
    ]);
  });
});
