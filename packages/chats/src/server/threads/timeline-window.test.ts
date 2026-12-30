import { describe, expect, test } from "bun:test";
import {
  type ChatsEvent,
  ChatsLimits,
  type PendingRequest,
  type TimelineItem,
  type TimelineQuery,
  TimelineWindowSchema,
  type TurnRecord,
} from "../../contract";
import type { IndexedTurn } from "../index/records";
import type { StepRecord } from "../thread-state/steps";
import type { Transcript } from "../transcript/format";
import { timelineWindow, windowTurns } from "./timeline-window";

const thread = "CONV-0123456789abcdef01234567";
const first = "0193a2b0-0000-7000-8000-000000000001";
const second = "0193a2b0-0000-7000-8000-000000000002";

function turn(id: string, ended: boolean): IndexedTurn {
  return {
    id,
    parent: null,
    agent: "claude-code",
    adapterVersion: null,
    model: null,
    effort: null,
    mode: null,
    status: ended ? "finished" : "running",
    startedAt: "2026-12-01T10:00:00Z",
    endedAt: ended ? "2026-12-01T10:01:00Z" : null,
    stopReason: null,
    context: null,
    cost: null,
    files: [],
    editOf: null,
  };
}

const transcript: Transcript = {
  head: {
    id: thread,
    title: "Fix login",
    folder: "~/work",
    createdAt: "2026-12-01T10:00:00Z",
    archived: false,
  },
  turns: [
    {
      record: turn(first, true),
      agentName: "Claude Code",
      rows: [
        { kind: "message", text: "Fix login" },
        { kind: "step", title: "Read login.ts" },
        { kind: "record", answer: "allow-once", title: "Edit login.ts", endedTurn: false },
        { kind: "reply-text", text: "Fixed." },
      ],
    },
    {
      record: turn(second, false),
      agentName: "Claude Code",
      rows: [{ kind: "message", text: "Now the tests" }],
    },
  ],
};

const step: StepRecord = {
  id: `${first}:1`,
  turnId: first,
  kind: "read",
  title: "Read login.ts",
  request: null,
  response: null,
  responseCut: null,
  locations: [],
  status: "finished",
  startedAt: "2026-12-01T10:00:10Z",
  endedAt: "2026-12-01T10:00:11Z",
};

const request: PendingRequest = {
  id: "request-0001",
  turnId: second,
  kind: "permission",
  title: "Run bun test",
  text: null,
  openedAt: "2026-12-01T10:02:00Z",
};

const liveTurn: TurnRecord = {
  ...turn(second, false),
  checkpointBefore: null,
  checkpointAfter: null,
  agentFiles: [],
};

/** The second turn's live events, from number 8. */
const live: ChatsEvent[] = [
  { thread, seq: 8, type: "turn", turn: liveTurn },
  { thread, seq: 9, type: "request", request },
  { thread, seq: 10, type: "request", request: { ...request, id: "request-0002" } },
  { thread, seq: 11, type: "request-closed", requestId: "request-0002", answer: "deny" },
];

describe("timelineWindow", () => {
  test("keeps a retry that ended with no rows while the turn above it shows", () => {
    const [done] = transcript.turns;
    if (!done) throw new Error("The sample has no turn.");
    const retry = {
      record: { ...turn(second, true), status: "stopped" as const, retryOf: first },
      agentName: "Claude Code",
      rows: [],
    };
    const chat = { transcript: { ...transcript, turns: [done, retry] }, events: [], seq: 7 };
    const newest = timelineWindow(chat, [], { limit: 1 });
    expect(newest.turns.map(({ id }) => id)).toEqual([first, second]);
    expect(newest.turns[1]?.retryOf).toBe(first);
    expect(newest.items.map(({ turnId }) => turnId)).toEqual([first]);
  });

  test("gives the transcript's rows newest first, with their step details", () => {
    const window = timelineWindow({ transcript, events: [], seq: 7 }, [step], { limit: 50 });
    expect(window.items.map(({ id }) => id)).toEqual([
      `${second}:0`,
      `${first}:3`,
      `${first}:2`,
      `${first}:1`,
      `${first}:0`,
    ]);
    expect(window.items[3]).toEqual({
      id: `${first}:1`,
      turnId: first,
      kind: "step",
      stepKind: "read",
      title: "Read login.ts",
      status: "finished",
      startedAt: "2026-12-01T10:00:10Z",
      endedAt: "2026-12-01T10:00:11Z",
    });
    expect(window.items[4]).toMatchObject({ kind: "message", sentAt: "2026-12-01T10:00:00Z" });
    expect(window.turns.map(({ id }) => id)).toEqual([first, second]);
    expect(window.turns[0]).toMatchObject({ checkpointBefore: null, agentFiles: [] });
    expect(window).toMatchObject({ hasMore: false, requests: [], seq: 7 });
  });

  test("gives a step the agent's own title, which the transcript's line words like the row", () => {
    const ran = { ...step, kind: "execute" as const, title: "bun test" };
    const worded: Transcript = {
      ...transcript,
      turns: transcript.turns.map((one, at) =>
        at === 0
          ? { ...one, rows: one.rows.with(1, { kind: "step", title: "Ran bun test" }) }
          : one,
      ),
    };
    const window = timelineWindow({ transcript: worded, events: [], seq: 7 }, [ran], { limit: 50 });
    expect(window.items[3]).toMatchObject({ stepKind: "execute", title: "bun test" });
  });

  test("gives a failed reply's notice with its tone and the agent's words", () => {
    const failed: Transcript = {
      ...transcript,
      turns: [
        {
          record: { ...turn(first, true), status: "failed" },
          agentName: "Claude Code",
          rows: [
            { kind: "message", text: "Hi" },
            { kind: "notice", tone: "error", text: "Failed to authenticate" },
          ],
        },
      ],
    };
    const window = timelineWindow({ transcript: failed, events: [], seq: 3 }, [], { limit: 50 });
    expect(window.items[0]).toEqual({
      id: `${first}:1`,
      turnId: first,
      kind: "notice",
      tone: "error",
      text: "Failed to authenticate",
    });
  });

  test("leaves out a step's details it doesn't have, and its time", () => {
    const window = timelineWindow({ transcript, events: [], seq: 7 }, [], { limit: 50 });
    expect(window.items[3]).toMatchObject({
      stepKind: "other",
      title: "Read login.ts",
      status: "finished",
      startedAt: "2026-12-01T10:00:00Z",
      endedAt: "2026-12-01T10:00:00Z",
    });
  });

  test("leaves the live turn to the stream, from the number before its first event", () => {
    const window = timelineWindow({ transcript, events: live, seq: 11 }, [step], { limit: 50 });
    expect(window.items.every(({ turnId }) => turnId === first)).toBe(true);
    expect(window.turns.map(({ id }) => id)).toEqual([first]);
    expect(window.seq).toBe(7);
    expect(window.requests).toEqual([request]);
  });

  test("pages back from an item", () => {
    const moment = { transcript, events: [], seq: 7 };
    const latest = timelineWindow(moment, [step], { limit: 2 });
    expect(latest.items.map(({ id }) => id)).toEqual([`${second}:0`, `${first}:3`]);
    expect(latest.hasMore).toBe(true);
    const older = timelineWindow(moment, [step], { before: `${first}:3`, limit: 2 });
    expect(older.items.map(({ id }) => id)).toEqual([`${first}:2`, `${first}:1`]);
    expect(older.turns.map(({ id }) => id)).toEqual([first]);
    const oldest = timelineWindow(moment, [step], { before: `${first}:1`, limit: 2 });
    expect(oldest.items.map(({ id }) => id)).toEqual([`${first}:0`]);
    expect(oldest.hasMore).toBe(false);
  });

  test("pages through many turns without losing or repeating a row, for any window size", () => {
    const id = (n: number) => `0193a3f0-7c4e-7a10-8000-${String(n).padStart(12, "0")}`;
    const turns: Transcript["turns"] = Array.from({ length: 9 }, (_, n) => ({
      record: turn(id(n + 1), true),
      agentName: "Claude Code",
      rows: [
        { kind: "message", text: `Message ${n + 1}` },
        ...Array.from({ length: n % 4 }, () => ({ kind: "step" as const, title: "Read a.ts" })),
      ],
    }));
    const steps = turns.map(({ record }) => ({
      ...step,
      id: `${record.id}:thinking-1`,
      turnId: record.id,
      kind: "think" as const,
      response: "Hmm",
    }));
    const moment = { transcript: { ...transcript, turns }, events: [], seq: 7 };
    const whole = timelineWindow(moment, steps, { limit: 200 });
    // Each turn adds a message and a thought. The number of steps varies.
    expect(whole.items).toHaveLength(9 + 9 + 12);
    expect(whole.hasMore).toBe(false);
    for (let limit = 1; limit <= 31; limit += 1) {
      const paged: TimelineItem[] = [];
      for (let before: string | undefined, more = true; more; before = paged.at(-1)?.id) {
        const query = { before, limit };
        const needed = new Set(windowTurns(moment, query).turns.map(({ record }) => record.id));
        const own = steps.filter(({ turnId }) => needed.has(turnId));
        const window = timelineWindow(moment, own, query);
        paged.push(...window.items);
        more = window.hasMore;
      }
      expect(paged).toEqual(whole.items);
    }
  });

  test("needs only the turns that fill the window, and none for an unknown item", () => {
    const moment = { transcript, events: [], seq: 7 };
    const idsOf = (query: TimelineQuery) =>
      windowTurns(moment, query).turns.map(({ record }) => record.id);
    expect(idsOf({ limit: 1 })).toEqual([second]);
    expect(idsOf({ limit: 2 })).toEqual([first, second]);
    expect(idsOf({ before: `${first}:3`, limit: 2 })).toEqual([first]);
    expect(idsOf({ before: "unknown:1", limit: 2 })).toEqual([]);
  });

  test("keeps a long reply's to-do list in every window that shows the reply", () => {
    const steps = Array.from({ length: 60 }, (_, n) => ({
      kind: "step" as const,
      title: `Step ${n + 1}`,
    }));
    const long: Transcript = {
      ...transcript,
      turns: [
        {
          record: turn(first, true),
          agentName: "Claude Code",
          rows: [
            { kind: "message", text: "Fix login" },
            { kind: "plan", entries: [{ text: "Fix it", status: "completed" }] },
            ...steps,
            { kind: "reply-text", text: "Fixed." },
          ],
        },
        transcript.turns[1]!,
      ],
    };
    const moment = { transcript: long, events: [], seq: 7 };
    const latest = timelineWindow(moment, [], { limit: 50 });
    // The list comes after the newest 50 rows even though the agent sent it near the start.
    expect(latest.items).toHaveLength(51);
    expect(latest.items.at(-2)?.id).toBe(`${first}:14`);
    expect(latest.items.at(-1)).toMatchObject({ id: `${first}:1`, kind: "plan" });
    expect(latest.hasMore).toBe(true);
    // Page back from row 14 to get rows 13 through 0, including the list again at row 1.
    const older = timelineWindow(moment, [], { before: `${first}:14`, limit: 50 });
    expect(older.items.map(({ id }) => id)).toEqual(
      Array.from({ length: 14 }, (_, n) => `${first}:${13 - n}`),
    );
    expect(older.hasMore).toBe(false);
    // A window without the reply doesn't get its list.
    const newest = timelineWindow(moment, [], { limit: 1 });
    expect(newest.items.map(({ id }) => id)).toEqual([`${second}:0`]);
    // The largest window still fits the contract with the added list.
    const largest = timelineWindow(
      {
        ...moment,
        transcript: {
          ...long,
          turns: [
            {
              ...long.turns[0]!,
              rows: [...long.turns[0]!.rows, ...Array(200).fill(steps[0])],
            },
          ],
        },
      },
      [],
      { limit: ChatsLimits.windowItems },
    );
    expect(largest.items).toHaveLength(ChatsLimits.windowItems + 1);
    expect(TimelineWindowSchema.omit({ start: true }).safeParse(largest).success).toBe(true);
  });

  test("gives nothing before an item the chat doesn't have", () => {
    const window = timelineWindow({ transcript, events: [], seq: 7 }, [], {
      before: "gone:0",
      limit: 2,
    });
    expect(window).toMatchObject({ items: [], turns: [], hasMore: false });
  });

  test("restores each thought after the message or step that preceded it", () => {
    const thought = (n: number, startedAt: string): StepRecord => ({
      ...step,
      id: `${first}:thinking-${n}`,
      kind: "think",
      title: "Thinking",
      response: `Thought ${n}`,
      startedAt,
      endedAt: "2026-12-01T10:00:20Z",
    });
    const saved = [
      thought(1, "2026-12-01T10:00:05Z"),
      step,
      thought(2, "2026-12-01T10:00:12Z"),
      thought(3, "2026-12-01T10:00:15Z"),
    ];
    const window = timelineWindow({ transcript, events: [], seq: 7 }, saved, { limit: 50 });
    expect(window.items.map(({ id }) => id).reverse()).toEqual([
      `${first}:0`,
      `${first}:thinking-1`,
      `${first}:1`,
      `${first}:thinking-2`,
      `${first}:thinking-3`,
      `${first}:2`,
      `${first}:3`,
      `${second}:0`,
    ]);
    expect(window.items.find(({ id }) => id === `${first}:thinking-2`)).toEqual({
      id: `${first}:thinking-2`,
      turnId: first,
      kind: "thinking",
      text: "Thought 2",
      startedAt: "2026-12-01T10:00:12Z",
      endedAt: "2026-12-01T10:00:20Z",
    });
  });

  test("keeps a tool call of the `think` kind as its step row, not a thought", () => {
    // Claude Code's to-do list, tasks and subagents are `think` steps, with their own rows.
    const todos: StepRecord = {
      ...step,
      kind: "think",
      title: "Update TODOs: Read login.ts, Fix it",
      response: "Todos have been modified successfully.",
    };
    const thought: StepRecord = { ...step, id: `${first}:thinking-1`, kind: "think" };
    const window = timelineWindow({ transcript, events: [], seq: 7 }, [todos, thought], {
      limit: 50,
    });
    expect(window.items.map(({ id, kind }) => `${kind} ${id}`).reverse()).toEqual([
      `message ${first}:0`,
      `step ${first}:1`,
      `thinking ${first}:thinking-1`,
      `record ${first}:2`,
      `reply-text ${first}:3`,
      `message ${second}:0`,
    ]);
  });

  test("places a thought at the end of its turn if the preceding step is missing", () => {
    const lost = { ...step, id: `${first}:9` };
    const thought = { ...step, id: `${first}:thinking-1`, kind: "think" as const };
    const window = timelineWindow({ transcript, events: [], seq: 7 }, [lost, thought], {
      limit: 50,
    });
    expect(window.items.map(({ id }) => id).slice(0, 3)).toEqual([
      `${second}:0`,
      `${first}:thinking-1`,
      `${first}:3`,
    ]);
  });
});
