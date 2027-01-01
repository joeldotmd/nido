import { describe, expect, test } from "bun:test";
import type { PendingRequest, ThreadHead, TimelineItem, TurnRecord } from "../contract";
import { isTurnRecord } from "../contract/guards";
import {
  canRetry,
  chatStatus,
  connectionStatus,
  repliedWords,
  replyEnd,
  statusTime,
  stepStatusWords,
} from "./status-words";

type StepItem = Extract<TimelineItem, { kind: "step" }>;

const at = (second: number) => new Date(Date.UTC(2026, 11, 21, 9, 0, second)).toISOString();
const agentName = () => "Claude Code";

const head = (state: ThreadHead["state"]): ThreadHead => ({
  id: "CONV-000000000000000000000001",
  title: "Fix total",
  folder: "~/shop",
  path: null,
  createdAt: at(0),
  lastActivityAt: at(0),
  archived: false,
  state,
  next: { agent: "claude-code", model: null, effort: null, mode: null },
  agents: ["claude-code"],
  riskyModesAllowed: false,
  branch: null,
  turns: 1,
});

const turn = (status: TurnRecord["status"]): TurnRecord => ({
  id: "T",
  parent: null,
  agent: "claude-code",
  adapterVersion: null,
  model: null,
  effort: null,
  mode: null,
  status,
  startedAt: at(0),
  endedAt: null,
  stopReason: null,
  context: null,
  cost: null,
  checkpointBefore: null,
  checkpointAfter: null,
  files: [],
  agentFiles: [],
  editOf: null,
});

const message: TimelineItem = {
  id: "T:0",
  turnId: "T",
  kind: "message",
  text: "Fix total, then run the tests",
  sentAt: at(0),
};

function step(change: Partial<StepItem>): StepItem {
  return {
    id: "T:1",
    turnId: "T",
    kind: "step",
    stepKind: "read",
    title: "Read src/auth/login.ts",
    status: "running",
    startedAt: at(2),
    endedAt: null,
    ...change,
  };
}

const status = (items: TimelineItem[], requests: PendingRequest[] = []) =>
  chatStatus({ head: head("running"), turns: [turn("running")], items, requests }, agentName);

describe("stepStatusWords", () => {
  test.each([
    ["think", "Thinking", "Thinking"],
    ["think", "Explore the auth code", "Explore the auth code"],
    ["think", "Compact conversation", "Compact conversation"],
    ["think", "Update TODOs: Fix total", "Update TODOs: Fix total"],
    ["read", "Read src/auth/login.ts", "Reading login.ts"],
    ["read", "Read /home/me/shop/src/price.ts", "Reading price.ts"],
    ["edit", "Edit src/auth/login.ts", "Editing login.ts"],
    ["edit", "Edit", "Editing"],
    ["read", "Read File", "Reading"],
    ["execute", "Terminal", "Running"],
    ["search", "Grep total", "Searching the code"],
    ["execute", "bun test price.test.ts", "Running tests"],
    ["execute", "npm run test:web", "Running tests"],
    ["execute", "pytest -q", "Running tests"],
    ["execute", "ls -la src", "Running ls -la src"],
    ["execute", "cat test.txt", "Running cat test.txt"],
    ["fetch", "Fetch https://example.com", "Fetching https://example.com"],
    ["other", "Ask a question", "Ask a question"],
  ] as const)("a running %s step titled %p says %p", (stepKind, title, words) => {
    expect(stepStatusWords(step({ stepKind, title }))).toBe(words);
  });
});

describe("chatStatus", () => {
  test("says nothing while the chat isn't working", () => {
    for (const state of ["idle", "interrupted", "failed"] as const) {
      expect(
        chatStatus(
          { head: head(state), turns: [turn("finished")], items: [message], requests: [] },
          agentName,
        ),
      ).toBeNull();
    }
    expect(chatStatus({ head: null, turns: [], items: [], requests: [] }, agentName)).toBeNull();
  });

  test("shows the agent name and counts from the start of the turn before the first update", () => {
    expect(status([message])).toEqual({ words: "Starting Claude Code", since: at(0) });
  });

  test("names the running step, timed from its start", () => {
    expect(status([message, step({ stepKind: "execute", title: "bun test" })])).toEqual({
      words: "Running tests",
      since: at(2),
    });
  });

  test("names the step Claude Code keeps pending while it runs", () => {
    expect(status([message, step({ status: "pending" })])?.words).toBe("Reading login.ts");
  });

  test("names the step started last when two run at once", () => {
    const first = step({ id: "T:1", title: "Read a.ts" });
    const second = step({ id: "T:2", title: "Read b.ts", startedAt: at(3) });
    expect(status([message, first, second])).toEqual({ words: "Reading b.ts", since: at(3) });
  });

  test("shows Thinking while a thought is streaming", () => {
    const thinking: TimelineItem = {
      id: "T:1",
      turnId: "T",
      kind: "thinking",
      text: "The total can go negative when",
      startedAt: at(1),
      endedAt: null,
    };
    expect(status([message, thinking])).toEqual({ words: "Thinking", since: at(1) });
  });

  test("writes while reply text arrives last, timed from the last step's end", () => {
    const done = step({ status: "finished", endedAt: at(5) });
    const reply: TimelineItem = { id: "T:2", turnId: "T", kind: "reply-text", text: "Fixed" };
    expect(status([message, done, reply])).toEqual({ words: "Writing", since: at(5) });
    expect(status([message, reply])).toEqual({ words: "Writing", since: at(0) });
  });

  test("shows Thinking between steps", () => {
    const done = step({ status: "finished", endedAt: at(4) });
    expect(status([message, done])).toEqual({ words: "Thinking", since: at(4) });
  });

  test("waits for permission while a request is open, timed from the request", () => {
    const request: PendingRequest = {
      id: "R1",
      turnId: "T",
      kind: "permission",
      title: "Edit .env",
      text: null,
      openedAt: at(6),
    };
    const waiting = step({ stepKind: "edit", title: "Edit .env", status: "waiting" });
    expect(
      chatStatus(
        {
          head: head("waiting"),
          turns: [turn("waiting")],
          items: [message, waiting],
          requests: [request],
        },
        agentName,
      ),
    ).toEqual({ words: "Waiting for permission", since: at(6) });
  });

  test("ignores the rows of earlier turns", () => {
    const earlier = step({ id: "S:1", turnId: "S", status: "running" });
    expect(status([earlier, message])?.words).toBe("Starting Claude Code");
  });
});

describe("repliedWords", () => {
  test("announces a complete reply or explains why it ended early", () => {
    expect(repliedWords(turn("finished"), agentName)).toBe("Claude Code replied");
    expect(repliedWords(turn("stopped"), agentName)).toBe("Stopped");
    expect(repliedWords({ ...turn("finished"), stopReason: "max_tokens" }, agentName)).toBe(
      "Output limit reached. Try asking Claude Code to continue.",
    );
    // Screen readers don't announce the error row when a reply fails.
    for (const other of ["failed", "running"] as const) {
      expect(repliedWords(turn(other), agentName)).toBeNull();
    }
    expect(repliedWords(undefined, agentName)).toBeNull();
  });
});

describe("replyEnd", () => {
  const words = (status: TurnRecord["status"], stopReason: string | null = null) =>
    replyEnd({ status, stopReason }, "Claude Agent")?.words ?? null;

  test("says why a reply ended early", () => {
    expect(words("stopped", "cancelled")).toBe("Stopped");
    expect(words("refused", "refusal")).toBe("Request refused. Try again.");
    for (const reason of ["max_tokens", "max_turn_requests"]) {
      expect(words("finished", reason)).toBe(
        "Output limit reached. Try asking Claude Agent to continue.",
      );
    }
  });

  test.each([
    ["server-restarted", "The server restarted."],
    ["agent-stopped", "Claude Agent stopped unexpectedly."],
    [undefined, "Reply interrupted."],
    ["power-lost", "Reply interrupted."],
  ])("says what cut off a reply, and screen readers hear the same: %p", (cause, words) => {
    const cut = { ...turn("interrupted"), interruption: cause };
    if (!isTurnRecord(cut)) throw new Error("A page would refuse this turn.");
    expect(replyEnd(cut, "Claude Agent")?.words).toBe(words);
    expect(repliedWords(cut, () => "Claude Agent")).toBe(words);
  });

  test("says nothing for a whole reply, a running one, or a failed one, whose error row says it", () => {
    expect(words("finished", "end_turn")).toBeNull();
    expect(words("finished")).toBeNull();
    for (const status of ["running", "waiting", "failed"] as const) {
      expect(words(status)).toBeNull();
    }
  });
});

describe("canRetry", () => {
  const ended = (status: TurnRecord["status"], stopReason: string | null = null) =>
    canRetry({ status, stopReason, endedAt: at(9) });

  test("allows every reply that ended early", () => {
    for (const status of ["stopped", "interrupted", "refused", "failed"] as const) {
      expect(ended(status)).toBe(true);
    }
    expect(ended("finished", "max_tokens")).toBe(true);
    expect(ended("finished", "max_turn_requests")).toBe(true);
  });

  test("refuses a whole reply and one that hasn't ended", () => {
    expect(ended("finished", "end_turn")).toBe(false);
    expect(canRetry({ status: "running", stopReason: null, endedAt: null })).toBe(false);
    expect(canRetry({ status: "interrupted", stopReason: null, endedAt: null })).toBe(false);
  });
});

describe("statusTime", () => {
  test("counts whole seconds, compact, from 0s", () => {
    const since = at(0);
    expect(statusTime(since, Date.parse(since) + 250).text).toBe("0s");
    expect(statusTime(since, Date.parse(since) + 12_900)).toEqual({
      text: "12s",
      spoken: "12 seconds",
    });
    expect(statusTime(since, Date.parse(since) + 90_000).text).toBe("1m 30s");
    // A browser clock a little behind the server's reads 0s, never a negative time.
    expect(statusTime(since, Date.parse(since) - 2000).text).toBe("0s");
  });
});

describe("connectionStatus", () => {
  const writing = { words: "Writing", since: at(3) };

  test("keeps the current status while live updates are connected", () => {
    expect(connectionStatus(writing, { working: true, serverDown: false, streamDown: false })).toBe(
      writing,
    );
  });

  test("shows Reconnecting… without a timer when only live updates fail", () => {
    expect(
      connectionStatus(writing, { working: true, serverDown: false, streamDown: true }),
    ).toEqual({
      words: "Reconnecting…",
      since: null,
    });
  });

  test("keeps the last status and freezes the timer when the server is unreachable", () => {
    for (const streamDown of [false, true]) {
      expect(connectionStatus(writing, { working: true, serverDown: true, streamDown })).toEqual({
        ...writing,
        held: true,
      });
    }
  });

  test("shows Reconnecting… before the first status arrives only if the server responds", () => {
    // The thread already shows that the agent is working, but the stream supplies the turn.
    expect(connectionStatus(null, { working: true, serverDown: false, streamDown: true })).toEqual({
      words: "Reconnecting…",
      since: null,
    });
    expect(
      connectionStatus(null, { working: true, serverDown: true, streamDown: true }),
    ).toBeNull();
  });

  test("leaves the status empty when an idle chat loses live updates", () => {
    expect(
      connectionStatus(null, { working: false, serverDown: false, streamDown: true }),
    ).toBeNull();
  });
});
