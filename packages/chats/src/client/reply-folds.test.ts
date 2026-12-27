import { describe, expect, test } from "bun:test";
import type { TimelineItem, TurnRecord } from "../contract";
import { replyFolds, summaryWords } from "./reply-folds";

const turnId = "0193a3f0-1c2b-7d4e-8f90-123456789abc";
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 22, 9, 0, seconds)).toISOString();

function turn(endedAt: string | null): TurnRecord {
  return {
    id: turnId,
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

const message: TimelineItem = {
  id: `${turnId}:0`,
  turnId,
  kind: "message",
  text: "Fix the redirect.",
  sentAt: at(0),
};
const note = (place: number, text: string): TimelineItem => ({
  id: `${turnId}:${place}`,
  turnId,
  kind: "reply-text",
  text,
});
const step = (
  place: number,
  from: number,
  to: number,
  status: "finished" | "failed" | "denied" = "finished",
): TimelineItem => ({
  id: `${turnId}:${place}`,
  turnId,
  kind: "step",
  stepKind: "read",
  title: "Read src/auth/login.ts",
  status,
  startedAt: at(from),
  endedAt: at(to),
});
const record: TimelineItem = {
  id: `${turnId}:9`,
  turnId,
  kind: "record",
  answer: "allow-once",
  title: "bun test",
  endedTurn: false,
};

const reply: TimelineItem[] = [
  message,
  note(1, "I'll read the sign-in code first."),
  step(2, 1, 3),
  step(3, 3, 4),
  note(4, "Now the tests."),
  step(5, 5, 17, "failed"),
  record,
  note(10, "The handler always goes home."),
];

describe("reply summaries", () => {
  test("group steps, permission decisions, and notes above the final answer", () => {
    const [fold, ...more] = replyFolds(reply, [turn(at(48))], "answer-only");
    expect(more).toEqual([]);
    expect(fold?.whole).toBe(true);
    expect(fold?.items.map((item) => item.id)).toEqual(
      [1, 2, 3, 4, 5, 9].map((place) => `${turnId}:${place}`),
    );
    expect(fold?.summary).toEqual({
      id: `${turnId}:9:summary`,
      turnId,
      kind: "summary",
      durationMs: 48_000,
      steps: 3,
      failedSteps: 1,
    });
    expect(fold && summaryWords(fold)).toEqual({
      lead: "Worked for 48s",
      rest: "3 steps · 1 failed",
      spoken: "Worked for 48 seconds, 3 steps, 1 failed",
    });
  });

  test("group steps separately between visible notes", () => {
    const folds = replyFolds(reply, [turn(at(48))], "answer-and-notes");
    expect(folds.map((fold) => fold.items.map((item) => item.id))).toEqual([
      [`${turnId}:2`, `${turnId}:3`],
      [`${turnId}:5`, `${turnId}:9`],
    ]);
    expect(folds.map((fold) => summaryWords(fold))).toEqual([
      { lead: "2 steps", rest: "3s", spoken: "2 steps, 3 seconds" },
      { lead: "1 step", rest: "12s · 1 failed", spoken: "1 step, 12 seconds, 1 failed" },
    ]);
  });

  test("never fold the to-do list, nor let it split a run of steps", () => {
    const list: TimelineItem = {
      id: `${turnId}:plan`,
      turnId,
      kind: "plan",
      entries: [{ text: "Read the sign-in code", status: "completed" }],
    };
    const withList = [message, step(1, 0, 1), list, step(2, 1, 2), note(10, "Done.")];
    const [fold] = replyFolds(withList, [turn(at(5))], "answer-only");
    expect(fold?.items.map((item) => item.id)).toEqual([`${turnId}:1`, `${turnId}:2`]);
    const runs = replyFolds(withList, [turn(at(5))], "answer-and-notes");
    expect(runs.map((run) => run.items.map((item) => item.id))).toEqual([
      [`${turnId}:1`, `${turnId}:2`],
    ]);
  });

  test("skip replies without an end time or steps", () => {
    expect(replyFolds(reply, [turn(null)], "answer-only")).toEqual([]);
    expect(replyFolds([message, note(1, "Hello.")], [turn(at(2))], "answer-only")).toEqual([]);
    expect(replyFolds(reply, [], "answer-only")).toEqual([]);
  });

  test("fold thoughts with steps without adding to the step count", () => {
    const thought = (place: number, from: number, to: number): TimelineItem => ({
      id: `${turnId}:thinking-${place}`,
      turnId,
      kind: "thinking",
      text: "The session drops it.",
      startedAt: at(from),
      endedAt: at(to),
    });
    const items = [
      message,
      thought(0, 0, 1),
      step(1, 1, 3),
      thought(1, 3, 4),
      step(2, 4, 6),
      thought(2, 6, 7),
      note(3, "Done."),
    ];
    const work = items.slice(1, 6).map((item) => item.id);
    for (const keep of ["answer-only", "answer-and-notes"] as const) {
      const folds = replyFolds(items, [turn(at(8))], keep);
      expect(folds.map((fold) => fold.items.map((item) => item.id))).toEqual([work]);
      expect(folds[0]?.summary.steps).toBe(2);
    }
    const noSteps = [message, thought(0, 0, 1), note(1, "pong")];
    expect(replyFolds(noSteps, [turn(at(2))], "answer-only")).toEqual([]);
  });

  test("leave out a denied step, which never ran", () => {
    const [fold] = replyFolds(
      [message, step(1, 0, 1), step(2, 1, 1, "denied"), record, note(10, "Done.")],
      [turn(at(5))],
      "answer-only",
    );
    expect(fold?.summary.steps).toBe(1);
    expect(fold?.items.map((item) => item.kind)).toEqual(["step", "record"]);
  });

  test("keep the denial that stopped the reply visible with either setting", () => {
    const stopped: TimelineItem = { ...record, id: `${turnId}:3`, answer: "deny", endedTurn: true };
    const [fold] = replyFolds([message, step(1, 0, 1), stopped], [turn(at(2))], "answer-only");
    expect(fold?.items.map((item) => item.id)).toEqual([`${turnId}:1`]);
    const [run] = replyFolds([message, step(1, 0, 1), stopped], [turn(at(2))], "answer-and-notes");
    expect(run?.items.map((item) => item.id)).toEqual([`${turnId}:1`]);
  });

  test("use “1 step” and show durations under 1s in milliseconds", () => {
    const [fold] = replyFolds(
      [message, step(1, 0, 0), note(2, "Done.")],
      [{ ...turn(at(0)), endedAt: new Date(Date.UTC(2026, 11, 22, 9, 0, 0, 640)).toISOString() }],
      "answer-only",
    );
    expect(fold && summaryWords(fold)).toEqual({
      lead: "Worked for 640ms",
      rest: "1 step",
      spoken: "Worked for 640 milliseconds, 1 step",
    });
  });
});
