import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import {
  type AgentInstallEvent,
  AgentInstallAnswerSchema,
  AgentInstallEventSchema,
  SpeechAnswerSchema,
  SpeechInstallEventSchema,
  AgentListAnswerSchema,
  AgentOptionsAnswerSchema,
  FavoritesAnswerSchema,
  ChangeThreadBodySchema,
  type ChatsEvent,
  ChatsEventSchema,
  ChatsEventsQuerySchema,
  ChatsLimits,
  NewThreadAnswerSchema,
  NewThreadBodySchema,
  RequestAnswerBodySchema,
  RequestAnsweredSchema,
  SendMessageAnswerSchema,
  SendMessageBodySchema,
  StepAnswerSchema,
  StopAnswerSchema,
  type ThreadHead,
  ThreadAnswerSchema,
  ThreadListAnswerSchema,
  type TimelineItem,
  TimelineItemSchema,
  ChatSearchAnswerSchema,
  ThreadHeadSchema,
  TimelineQuerySchema,
  WaitingMessageAnswerSchema,
  TimelineWindowSchema,
  type TurnRecord,
  TurnRecordSchema,
  AttachmentSchema,
  AttachmentUploadQuerySchema,
  UploadRemovedSchema,
  attachmentKind,
  type AttachmentKind,
} from "./index";
import {
  isAgentInstallAnswer,
  isAgentOptionsAnswer,
  isFavoritesAnswer,
  isSpeechAnswer,
  isSpeechInstallEvent,
  isAgentInstallEvent,
  isAgentListAnswer,
  isChatsEvent,
  isNewThreadAnswer,
  isRequestAnswered,
  isSendMessageAnswer,
  isStepAnswer,
  isStopAnswer,
  isThreadAnswer,
  isThreadListAnswer,
  isTimelineItem,
  isChatSearchAnswer,
  isThreadHead,
  isTimelineWindow,
  isWaitingMessageAnswer,
  isTurnRecord,
  isAttachment,
  isUploadRemoved,
} from "./guards";

const thread = "CONV-6f1c0a9be4d27c3a5b8e9f10";
const otherThread = "CONV-00000000000000000000beef";
const turnId = "0193a3f0-1c2b-7d4e-8f90-123456789abc";
const start = "0193a3f0-1c2b-4d4e-8f90-123456789abd";
const parentId = "0193a3f0-0000-7000-8000-000000000001";
const at = "2026-12-01T14:02:11Z";
const later = "2026-12-01T14:03:00Z";

const head: ThreadHead = {
  id: thread,
  title: "Fix login redirect",
  folder: "~/code/shop-web",
  path: `sources/conversations/nido-chats/2026/${thread}/transcript.md`,
  createdAt: at,
  lastActivityAt: later,
  archived: false,
  state: "running",
  next: { agent: "claude-code", model: "opus-5.5", effort: "high", mode: "default" },
  agents: ["claude-code"],
  riskyModesAllowed: false,
  branch: null,
  turns: 1,
};

const turn: TurnRecord = {
  id: turnId,
  parent: parentId,
  agent: "claude-code",
  adapterVersion: "0.112.0",
  model: "opus-5.5",
  effort: "high",
  mode: "default",
  status: "finished",
  startedAt: at,
  endedAt: later,
  stopReason: "end_turn",
  context: { used: 41_200, size: 200_000 },
  cost: { amount: 0.42, currency: "USD" },
  checkpointBefore: "a".repeat(40),
  checkpointAfter: "b".repeat(64),
  files: [{ path: "src/login.ts", added: 4, removed: 1 }],
  agentFiles: ["src/login.ts"],
  editOf: null,
};

const uploadId = "0b7e4a52-6f1d-4c3a-9e58-2d9f7a1c6b30";

/** One of every timeline item kind. */
const items: TimelineItem[] = [
  {
    id: `${turnId}:0`,
    turnId,
    kind: "message",
    text: "Why does the login redirect loop?",
    sentAt: at,
  },
  { id: `${turnId}:1`, turnId, kind: "reply-text", text: "I'll read the redirect code first." },
  {
    id: `${turnId}:2`,
    turnId,
    kind: "step",
    stepKind: "execute",
    title: "bun test tests/login.test.ts",
    status: "finished",
    startedAt: at,
    endedAt: later,
  },
  {
    id: `${turnId}:3`,
    turnId,
    kind: "thinking",
    text: "The cookie…",
    startedAt: at,
    endedAt: null,
  },
  { id: `${turnId}:4`, turnId, kind: "summary", durationMs: 48_000, steps: 9, failedSteps: 1 },
  {
    id: `${turnId}:5`,
    turnId,
    kind: "record",
    answer: "allow-once",
    title: "Run bun test",
    endedTurn: false,
  },
  {
    id: `${turnId}:6`,
    turnId,
    kind: "plan",
    entries: [
      { text: "Read the redirect code", status: "completed" },
      { text: "Fix the cookie check", status: "in-progress" },
    ],
  },
  { id: `${turnId}:7`, turnId: null, kind: "divider", agent: "codex" },
  { id: `${turnId}:8`, turnId: null, kind: "event", text: "Codex read the transcript." },
  {
    id: `${turnId}:9`,
    turnId,
    kind: "notice",
    tone: "warning",
    text: "Claude Code stopped before finishing.",
  },
  { id: `${turnId}:10`, turnId, kind: "files", files: turn.files },
  {
    id: `${turnId}:11`,
    turnId: null,
    kind: "setup",
    steps: [{ title: "Running bun install", status: "running" }],
  },
];

const request = {
  id: "request-0001",
  turnId,
  kind: "permission",
  title: "Write ../notes.md",
  text: null,
  openedAt: at,
} as const;

/** One of every live event type. */
const installBase = {
  agentId: "claude-code",
  startedAt: "2026-12-23T14:02:11Z",
  elapsedMs: 6_000,
  askedBy: "agent" as const,
};
const installEvents: AgentInstallEvent[] = [
  { ...installBase, type: "install-step", step: { kind: "finding-version" } },
  {
    ...installBase,
    type: "install-step",
    step: { kind: "downloading", version: "0.119.2", bytes: 12_000_000 },
  },
  {
    ...installBase,
    type: "install-step",
    step: { kind: "starting", version: "0.119.2", bytes: 42_000_000 },
  },
  { ...installBase, type: "install-ended", end: { kind: "installed", version: "0.119.2" } },
  { ...installBase, type: "install-ended", end: { kind: "failed", reason: "disk-full" } },
  { ...installBase, type: "install-ended", end: { kind: "canceled" } },
];

const events: ChatsEvent[] = [
  { thread, seq: 1, type: "thread", head },
  { thread, seq: 2, type: "turn", turn },
  ...items.map((item, index): ChatsEvent => ({ thread, seq: 3 + index, type: "item", item })),
  { thread, seq: 20, type: "text", itemId: `${turnId}:1`, append: " Then the tests." },
  { thread, seq: 21, type: "request", request },
  { thread, seq: 22, type: "request-closed", requestId: request.id, answer: "cancelled" },
  { thread, seq: 23, type: "resync" },
];

const sendAnswer = { key: "device-key-0001", turnId, queued: false };

/** A command step with truncated output. */
const stepAnswer = {
  step: {
    id: `${turnId}:2`,
    turnId,
    kind: "execute",
    title: "bun test tests/login.test.ts",
    request: '{"command":"bun test tests/login.test.ts"}',
    response: "1 pass\n0 fail\n",
    responseCut: { bytes: 3_355_443 },
    locations: [{ path: "tests/login.test.ts", line: null }],
    status: "failed",
    startedAt: at,
    endedAt: later,
  },
} as const;

type Case = { name: string; schema: z.ZodType; value: object; guard?: (value: unknown) => boolean };

/** Sample requests and responses, with browser guards where available. */
const cases: Case[] = [
  {
    name: "thread list",
    schema: ThreadListAnswerSchema,
    value: { threads: [head] },
    guard: isThreadListAnswer,
  },
  { name: "thread", schema: ThreadAnswerSchema, value: { thread: head }, guard: isThreadAnswer },
  {
    name: "attachment",
    schema: AttachmentSchema,
    value: {
      id: uploadId,
      name: "report.pdf",
      kind: "pdf",
      size: 20_480,
    },
    guard: isAttachment,
  },
  {
    name: "upload removed",
    schema: UploadRemovedSchema,
    value: { removed: true },
    guard: isUploadRemoved,
  },
  {
    name: "new thread",
    schema: NewThreadAnswerSchema,
    value: { thread: head, message: sendAnswer },
    guard: isNewThreadAnswer,
  },
  {
    name: "waiting message's text",
    schema: WaitingMessageAnswerSchema,
    value: { text: "Then run the tests" },
    guard: isWaitingMessageAnswer,
  },
  { name: "turn record", schema: TurnRecordSchema, value: turn, guard: isTurnRecord },
  {
    name: "timeline window",
    schema: TimelineWindowSchema,
    value: { items, turns: [turn], requests: [request], hasMore: true, seq: 23, start },
    guard: isTimelineWindow,
  },
  {
    name: "a chat's search answer",
    schema: ChatSearchAnswerSchema,
    value: {
      total: 1,
      matches: [{ itemId: `${turnId}:0`, turnId, place: 0, text: "Why?", start: 0, length: 3 }],
    },
    guard: isChatSearchAnswer,
  },
  {
    name: "send answer",
    schema: SendMessageAnswerSchema,
    value: sendAnswer,
    guard: isSendMessageAnswer,
  },
  { name: "step answer", schema: StepAnswerSchema, value: stepAnswer, guard: isStepAnswer },
  { name: "stop answer", schema: StopAnswerSchema, value: { turnId: null }, guard: isStopAnswer },
  {
    name: "request answered",
    schema: RequestAnsweredSchema,
    value: { requestId: request.id, answer: "deny" },
    guard: isRequestAnswered,
  },
  {
    name: "agent list",
    schema: AgentListAnswerSchema,
    value: {
      agents: [
        {
          id: "claude-code",
          name: "Claude Agent",
          programName: "Claude Code",
          version: "2.1.331",
          status: "ready",
          adapter: {
            state: "installing",
            version: "0.119.1",
            listedVersion: "0.119.2",
            installedAt: "2026-12-23T14:14:00Z",
            askedBy: "screen",
          },
        },
        {
          id: "codex",
          name: "Codex",
          programName: "Codex",
          version: null,
          status: "not-installed",
          adapter: {
            state: "not-installed",
            version: null,
            listedVersion: null,
            installedAt: null,
            askedBy: null,
          },
        },
        {
          id: "fake",
          name: "Fake agent",
          programName: "Fake agent",
          version: "1.0.0",
          status: "ready",
          adapter: null,
        },
      ],
    },
    guard: isAgentListAnswer,
  },
  {
    name: "install answer",
    schema: AgentInstallAnswerSchema,
    value: {
      adapter: {
        state: "installing",
        version: null,
        listedVersion: "0.119.2",
        installedAt: null,
        askedBy: null,
      },
    },
    guard: isAgentInstallAnswer,
  },
  {
    name: "agent options answer",
    schema: AgentOptionsAnswerSchema,
    value: {
      model: "opus",
      models: [
        {
          id: "opus",
          name: "Opus",
          description: null,
          efforts: [{ id: "low", name: "Low" }],
          defaultEffort: "low",
        },
        { id: "haiku", name: "Haiku", description: "Quick", efforts: null, defaultEffort: null },
      ],
      mode: "plan",
      modes: [
        { id: "plan", name: "Plan", description: "Plans first", risky: false },
        { id: "yolo", name: "Never ask", description: null, risky: true },
      ],
      recent: [{ agent: "claude-code", model: "opus", effort: null }],
    },
    guard: isAgentOptionsAnswer,
  },
  {
    name: "favorites answer",
    schema: FavoritesAnswerSchema,
    value: { favorites: [{ agent: "claude-code", model: "opus", effort: "high" }] },
    guard: isFavoritesAnswer,
  },
  {
    name: "speech answer",
    schema: SpeechAnswerSchema,
    value: {
      supported: true,
      inUse: "sample-model",
      models: [
        {
          id: "sample-model",
          name: "Sample 1.0",
          shortName: "Sample",
          maker: "Sample",
          license: "MIT",
          credit: null,
          downloadBytes: 0,
          installedBytes: 720_000_000,
          memoryBytes: 830_000_000,
          wordErrorRate: 6.3,
          speed: { kind: "live", sentenceMs: 600 },
          languages: ["English"],
          state: "installed",
        },
      ],
    },
    guard: isSpeechAnswer,
  },
  {
    name: "speech install step",
    schema: SpeechInstallEventSchema,
    value: {
      modelId: "sample-model",
      startedAt: "2026-12-28T08:00:00.000Z",
      elapsedMs: 48_000,
      type: "install-step",
      step: { kind: "downloading", bytes: 1, totalBytes: 2 },
    },
    guard: isSpeechInstallEvent,
  },
  {
    name: "speech install end",
    schema: SpeechInstallEventSchema,
    value: {
      modelId: "sample-model",
      startedAt: "2026-12-28T08:00:00.000Z",
      elapsedMs: 48_000,
      type: "install-ended",
      end: { kind: "failed", reason: "integrity" },
    },
    guard: isSpeechInstallEvent,
  },
  {
    name: "speech model in use",
    schema: SpeechInstallEventSchema,
    value: { type: "in-use", modelId: "sample-model" },
    guard: isSpeechInstallEvent,
  },
  {
    name: "speech model removal",
    schema: SpeechInstallEventSchema,
    value: { type: "removed", modelId: "sample-model" },
    guard: isSpeechInstallEvent,
  },
  ...installEvents.map((event) => ({
    name: `${event.type} ${"step" in event ? event.step.kind : event.end.kind} event`,
    schema: AgentInstallEventSchema,
    value: event,
    guard: isAgentInstallEvent,
  })),
  ...items.map((item) => ({
    name: `${item.kind} item`,
    schema: TimelineItemSchema,
    value: item,
    guard: isTimelineItem,
  })),
  ...events.map((event) => ({
    name: `${event.type} event`,
    schema: ChatsEventSchema,
    value: event,
    guard: isChatsEvent,
  })),
  {
    name: "send body",
    schema: SendMessageBodySchema,
    value: { key: "device-key-0001", text: "Run the tests" },
  },
  {
    name: "send body with only a file",
    schema: SendMessageBodySchema,
    value: { key: "device-key-0001", text: "", files: [uploadId] },
  },
  {
    name: "new thread body",
    schema: NewThreadBodySchema,
    value: {
      folder: "~/code/shop-web",
      choice: head.next,
      message: { key: "device-key-0001", text: "Hi" },
    },
  },
  {
    name: "change thread body",
    schema: ChangeThreadBodySchema,
    value: { next: { model: "opus", effort: null } },
  },
  {
    name: "change thread mode body",
    schema: ChangeThreadBodySchema,
    value: { next: { mode: "plan" } },
  },
  { name: "request body", schema: RequestAnswerBodySchema, value: { answer: "allow-once" } },
];

const withField = (value: object, key: string, field: unknown) => ({ ...value, [key]: field });

const without = (value: object, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

describe("the Chats contract", () => {
  test("has a sample of every timeline item kind and every event type", () => {
    const kinds = TimelineItemSchema.options.map((option) => option.shape.kind.value);
    expect(items.map((item) => item.kind).sort()).toEqual([...kinds].sort());
    const types = ChatsEventSchema.options.map((option) => option.shape.type.value);
    expect([...new Set(events.map((event) => event.type))].sort()).toEqual([...types].sort());
  });

  test.each(cases.map((c) => [c.name, c] as const))("%s round-trips through JSON", (_name, c) => {
    expect(c.schema.parse(JSON.parse(JSON.stringify(c.value)))).toEqual(c.value);
  });

  test.each(cases.map((c) => [c.name, c] as const))(
    "%s is refused with an unknown field, so nothing extra leaks through",
    (_name, c) => {
      expect(c.schema.safeParse(withField(c.value, "env", { TOKEN: "secret" })).success).toBe(
        false,
      );
    },
  );

  test.each([
    [
      "a chat ID that isn't CONV- and 24 hex",
      ThreadAnswerSchema,
      { thread: { ...head, id: "CONV-123" } },
    ],
    [
      "a turn ID that isn't UUIDv7",
      TurnRecordSchema,
      { ...turn, id: "0193a3f0-1c2b-4d4e-8f90-123456789abc" },
    ],
    [
      "a time with an offset, not UTC",
      TurnRecordSchema,
      { ...turn, startedAt: "2026-12-01T14:02:11+01:00" },
    ],
    ["an unknown turn status", TurnRecordSchema, { ...turn, status: "done" }],
    ["an unknown interruption", TurnRecordSchema, { ...turn, interruption: "power-lost" }],
    [
      "a negative line count",
      TurnRecordSchema,
      { ...turn, files: [{ path: "a", added: -1, removed: 0 }] },
    ],
    ["a checkpoint that isn't a commit", TurnRecordSchema, { ...turn, checkpointAfter: "HEAD" }],
    ["a lowercase currency", TurnRecordSchema, { ...turn, cost: { amount: 1, currency: "usd" } }],
    ["an unknown item kind", TimelineItemSchema, { ...items[1], kind: "banner" }],
    ["a message with no turn", TimelineItemSchema, { ...items[0], turnId: null }],
    ["an empty message", SendMessageBodySchema, { key: "device-key-0001", text: "" }],
    [
      "a message with no text and an empty list of files",
      SendMessageBodySchema,
      { key: "device-key-0001", text: "", files: [] },
    ],
    [
      "a message with one file twice",
      SendMessageBodySchema,
      { key: "device-key-0001", text: "", files: [uploadId, uploadId] },
    ],
    [
      "an eleventh file",
      SendMessageBodySchema,
      {
        key: "device-key-0001",
        text: "",
        files: Array.from({ length: 11 }, () => crypto.randomUUID()),
      },
    ],
    ["a message key with a slash", SendMessageBodySchema, { key: "device/key/0001", text: "Hi" }],
    ["an item ID with a space", TimelineItemSchema, { ...items[1], id: "turn 1" }],
    ["an agent ID in capitals", ThreadAnswerSchema, { thread: { ...head, agents: ["Claude"] } }],
    ["an event numbered 0", ChatsEventSchema, { thread, seq: 0, type: "resync" }],
    ["an event with no chat", ChatsEventSchema, { seq: 1, type: "resync" }],
    [
      "an empty text piece",
      ChatsEventSchema,
      { thread, seq: 1, type: "text", itemId: "a:1", append: "" },
    ],
    ["a request answer Chats never sends", RequestAnswerBodySchema, { answer: "allow-always" }],
    ["a missing nullable field", StopAnswerSchema, {}],
    [
      "an install failure reason Chats never sends",
      AgentInstallEventSchema,
      { ...installBase, type: "install-ended", end: { kind: "failed", reason: "oops" } },
    ],
    [
      "a negative download size",
      AgentInstallEventSchema,
      { ...installEvents[0], step: { kind: "downloading", version: "1.0.0", bytes: -1 } },
    ],
    ["an unknown step kind", StepAnswerSchema, { step: { ...stepAnswer.step, kind: "shell" } }],
  ])("refuses %s", (_name, schema: z.ZodType, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });

  describe("size limits", () => {
    const text = (length: number) => "x".repeat(length);
    test.each([
      [
        "a message",
        (n: number) => ({ key: "device-key-0001", text: text(n) }),
        SendMessageBodySchema,
        ChatsLimits.textChars,
      ],
      [
        "a reply's text",
        (n: number) => ({ ...items[1], text: text(n) }),
        TimelineItemSchema,
        ChatsLimits.textChars,
      ],
      [
        "a streamed piece",
        (n: number) => ({ thread, seq: 1, type: "text", itemId: "a:1", append: text(n) }),
        ChatsEventSchema,
        ChatsLimits.textPieceChars,
      ],
      [
        "a title",
        (n: number) => ({ thread: { ...head, title: text(n) } }),
        ThreadAnswerSchema,
        ChatsLimits.titleChars,
      ],
      [
        "a step's title",
        (n: number) => ({ ...items[2], title: text(n) }),
        TimelineItemSchema,
        ChatsLimits.stepTitleChars,
      ],
      [
        "a folder",
        (n: number) => ({ thread: { ...head, folder: text(n) } }),
        ThreadAnswerSchema,
        ChatsLimits.pathChars,
      ],
      [
        "a model name",
        (n: number) => ({ ...turn, model: text(n) }),
        TurnRecordSchema,
        ChatsLimits.labelChars,
      ],
      [
        "a turn's files",
        (n: number) => ({ ...turn, files: Array.from({ length: n }, () => turn.files[0]) }),
        TurnRecordSchema,
        ChatsLimits.filesPerTurn,
      ],
      [
        "a window's items",
        (n: number) => ({
          items: Array.from({ length: n }, () => items[1]),
          turns: [],
          requests: [],
          hasMore: false,
          seq: 0,
          start,
        }),
        TimelineWindowSchema,
        ChatsLimits.windowItems + 1,
      ],
    ] as const)("%s holds at its limit and is refused past it", (_name, make, schema, limit) => {
      expect(schema.safeParse(make(limit)).success).toBe(true);
      expect(schema.safeParse(make(limit + 1)).success).toBe(false);
    });
  });

  describe("the live stream's query", () => {
    test("reads the chats and the last number seen in each", () => {
      expect(
        ChatsEventsQuerySchema.parse({
          threads: `${thread},${otherThread}`,
          after: `${thread}:12`,
          start,
        }),
      ).toEqual({ threads: [thread, otherThread], after: { [thread]: 12 }, start });
      expect(ChatsEventsQuerySchema.parse({ threads: thread })).toEqual({
        threads: [thread],
        after: {},
      });
    });

    test.each([
      ["no chats", { threads: "" }],
      ["a bad chat ID", { threads: "CONV-1" }],
      ["a number for a chat it doesn't follow", { threads: thread, after: `${otherThread}:3` }],
      ["a number that isn't one", { threads: thread, after: `${thread}:x` }],
      ["a chat named twice", { threads: `${thread},${thread}` }],
      ["two numbers for one chat", { threads: thread, after: `${thread}:3,${thread}:4` }],
      ["a start ID that isn't a UUID", { threads: thread, start: "1" }],
      ["an unknown field", { threads: thread, since: "1" }],
    ])("refuses %s", (_name, query) => {
      expect(ChatsEventsQuerySchema.safeParse(query).success).toBe(false);
    });

    test(`follows at most ${ChatsLimits.streamThreads} chats`, () => {
      const ids = (n: number) =>
        Array.from({ length: n }, (_, i) => `CONV-${i.toString(16).padStart(24, "0")}`).join(",");
      expect(
        ChatsEventsQuerySchema.safeParse({ threads: ids(ChatsLimits.streamThreads) }).success,
      ).toBe(true);
      expect(
        ChatsEventsQuerySchema.safeParse({ threads: ids(ChatsLimits.streamThreads + 1) }).success,
      ).toBe(false);
    });
  });

  describe("the timeline's query", () => {
    test("reads the limit from the query string, with 50 by default", () => {
      expect(TimelineQuerySchema.parse({})).toEqual({ limit: 50 });
      expect(TimelineQuerySchema.parse({ before: `${turnId}:3`, limit: "20" })).toEqual({
        before: `${turnId}:3`,
        limit: 20,
      });
    });

    test.each(["0", "201", "1.5", "ten"])("refuses the limit %s", (limit) => {
      expect(TimelineQuerySchema.safeParse({ limit }).success).toBe(false);
    });
  });
});

describe("the browser's guards", () => {
  const guarded = cases.flatMap((c) =>
    c.guard ? [[c.name, c.schema, c.value, c.guard] as const] : [],
  );

  test.each(guarded)(
    "%s: the guard accepts what the schema accepts",
    (_name, schema, value, guard) => {
      expect(schema.safeParse(value).success).toBe(true);
      expect(guard(value)).toBe(true);
    },
  );

  test.each(guarded)("%s: both refuse it with any field missing", (_name, schema, value, guard) => {
    for (const key of Object.keys(value)) {
      const rest = without(value, key);
      expect([key, schema.safeParse(rest).success]).toEqual([key, false]);
      expect([key, guard(rest)]).toEqual([key, false]);
    }
  });

  test.each(guarded)("%s: both refuse a field of the wrong type", (_name, schema, value, guard) => {
    for (const key of Object.keys(value)) {
      const wrong = withField(value, key, Symbol("wrong"));
      expect([key, schema.safeParse(wrong).success]).toEqual([key, false]);
      expect([key, guard(wrong)]).toEqual([key, false]);
    }
  });

  test("the schema and browser guard accept a null transcript path before the first turn", () => {
    const value = { ...head, path: null, turns: 0 };
    expect([ThreadHeadSchema.safeParse(value).success, isThreadHead(value)]).toEqual([true, true]);
  });

  test("a page accepts a turn whose cause only a newer server knows", () => {
    expect(isTurnRecord({ ...turn, interruption: "power-lost" })).toBe(true);
    expect(isTurnRecord({ ...turn, interruption: 1 })).toBe(false);
  });

  test("both check the messages that wait in a chat's head", () => {
    const waiting = { key: "message-key-1", turnId, text: "Then run the tests", cut: false };
    const check = (value: unknown) => [
      ThreadHeadSchema.safeParse(value).success,
      isThreadHead(value),
    ];
    expect(check({ ...head, waiting: [waiting] })).toEqual([true, true]);
    expect(check({ ...head, waiting: null })).toEqual([false, false]);
    for (const field of Object.keys(waiting)) {
      expect([field, ...check({ ...head, waiting: [without(waiting, field)] })]).toEqual([
        field,
        false,
        false,
      ]);
    }
  });

  test.each([
    ["an item of an unknown kind", { ...items[1], kind: "banner" }, isTimelineItem],
    ["an event of an unknown type", { thread, seq: 1, type: "reset" }, isChatsEvent],
    ["a negative event number", { thread, seq: -1, type: "resync" }, isChatsEvent],
    ["an unknown turn status", { ...turn, status: "done" }, isTurnRecord],
    ["an unknown chat state", { thread: { ...head, state: "busy" } }, isThreadAnswer],
    [
      "an answer Chats never sends",
      { requestId: "request-0001", answer: "allow-always" },
      isRequestAnswered,
    ],
    ["null", null, isThreadListAnswer],
    ["a list", [head], isThreadListAnswer],
  ] as const)("both refuse %s", (_name, value, guard) => {
    const schemaFor = cases.find((c) => c.guard === guard)?.schema;
    expect(schemaFor?.safeParse(value).success).toBe(false);
    expect(guard(value)).toBe(false);
  });
});

describe("an attachment", () => {
  test.each([
    ["png", "\x89PNG\r\n\x1a\n...."],
    ["jpeg", "\xff\xd8\xff\xe0........"],
    ["gif", "GIF87a......"],
    ["gif", "GIF89a......"],
    ["webp", "RIFF\x10\0\0\0WEBPVP8 "],
    ["pdf", "%PDF-1.7...."],
    ["file", "RIFF\x10\0\0\0WAVEfmt "],
    ["file", "<svg></svg>"],
    ["file", "GIF"],
    ["file", ""],
  ])("is a %s by its first bytes: %j", (kind, start) => {
    expect(attachmentKind(Buffer.from(start, "latin1"))).toBe(kind as AttachmentKind);
  });

  test.each([
    ["report.pdf", "report.pdf"],
    ["../../a b.txt", "a b.txt"],
    ["C:\\photos\\Übersicht.png", "Übersicht.png"],
    ["a\u0000\nb.txt", "ab.txt"],
    [".env", ".env"],
  ])("keeps only the file's name of %j", (sent, name) => {
    expect(AttachmentUploadQuerySchema.parse({ name: sent })).toEqual({ name });
  });

  test.each(["", " ", "..", "a/..", "a/", "x".repeat(256)])("refuses the name %j", (name) => {
    expect(AttachmentUploadQuerySchema.safeParse({ name }).success).toBe(false);
  });
});

describe("a message that is only files", () => {
  const png = { name: "loop.png", kind: "png", size: 20_480 };
  const saved = { ...png, path: "sources/chat/attachments/loop.png" };
  const item = (file: object) => ({ ...items[0], text: "", files: [saved, file] });
  const thread = (file: object) => ({
    thread: {
      ...head,
      waiting: [{ key: "device-key-0001", turnId, text: "", cut: false, files: [file] }],
    },
  });
  const undone = (file: object) => ({ text: "", files: [file] });

  test.each([
    ["message item", TimelineItemSchema, isTimelineItem, item({ ...png, path: null }), item(png)],
    [
      "waiting message",
      ThreadAnswerSchema,
      isThreadAnswer,
      thread({ name: "loop.png", kind: "png" }),
      thread({ name: "loop.png", kind: "photo" }),
    ],
    [
      "undone message",
      WaitingMessageAnswerSchema,
      isWaitingMessageAnswer,
      undone({ ...png, id: uploadId }),
      undone(png),
    ],
  ])("%s: the schema and the guard agree", (_name, schema: z.ZodType, guard, good, bad) => {
    expect([schema.safeParse(good).success, guard(good)]).toEqual([true, true]);
    expect([schema.safeParse(bad).success, guard(bad)]).toEqual([false, false]);
  });
});

test("an attachment can omit dimensions or include both width and height", () => {
  const file = { id: uploadId, name: "photo.png", kind: "png", size: 3 };
  const checks = (dimensions: object) => {
    const value = { ...file, dimensions };
    return [AttachmentSchema.safeParse(value).success, isAttachment(value)];
  };
  expect(isAttachment(file)).toBe(true);
  expect(checks({ width: 640, height: 480 })).toEqual([true, true]);
  expect(checks({ width: 640 })).toEqual([false, false]);
});
