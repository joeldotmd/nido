import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ChatIndex } from "./chat-index";
import { listEntry } from "./records";
import { connect } from "./schema";
import { conversationId, transcript, turn, turnId } from "./test-transcripts";

let index: ChatIndex;

function build(transcripts: unknown[]) {
  const db = connect(":memory:");
  const skipped = ChatIndex.build(db, transcripts);
  index = new ChatIndex(db);
  return skipped;
}

beforeEach(() => {
  build([]);
});

afterEach(() => {
  index.close();
});

describe("listEntry", () => {
  test("takes the latest turn time, the agents in the order they joined and the last status", () => {
    const chat = transcript(1, 0, {
      turns: [
        { record: turn(1, { agent: "codex" }), rows: ["message"] },
        { record: turn(2), rows: ["message"] },
        { record: turn(3, { agent: "codex", status: "interrupted", endedAt: null }), rows: [] },
      ],
    });
    expect(listEntry(chat)).toMatchObject({
      lastActivityAt: "2026-12-01T14:03:00Z",
      agents: ["codex", "claude-code"],
      turns: 3,
      lastStatus: "interrupted",
    });
  });

  test("compares times as instants, not as text", () => {
    const chat = transcript(1, 0, {
      createdAt: "2026-12-01T14:00:11Z",
      turns: [
        {
          record: turn(1, { startedAt: "2026-12-01T14:00:11.5Z", endedAt: null }),
          rows: [],
        },
      ],
    });
    expect(listEntry(chat).lastActivityAt).toBe("2026-12-01T14:00:11.5Z");
  });

  test("a chat with no turns has its creation time and no status", () => {
    expect(listEntry(transcript(1, 0))).toMatchObject({
      lastActivityAt: "2026-12-01T14:00:00Z",
      agents: [],
      turns: 0,
      lastStatus: null,
    });
  });
});

describe("ChatIndex", () => {
  test("lists chats with the latest activity first, and archived ones only when asked", () => {
    index.indexTranscript(transcript(1, 1));
    index.indexTranscript(transcript(2, 3));
    index.indexTranscript(transcript(3, 2, { archived: true }));

    expect(index.listChats().map(({ id }) => id)).toEqual([conversationId(2), conversationId(1)]);
    expect(index.listChats({ archived: true }).map(({ id }) => id)).toEqual([
      conversationId(2),
      conversationId(3),
      conversationId(1),
    ]);
  });

  test("gives back each turn as indexed, in transcript order", () => {
    const chat = transcript(1, 0, {
      turns: [
        { record: turn(2, { parent: null }), rows: [] },
        { record: turn(1, { parent: turnId(2), context: null, cost: null, files: [] }), rows: [] },
      ],
    });
    index.indexTranscript(chat);
    expect(index.turns(chat.id)).toEqual(chat.turns.map(({ record }) => record));
  });

  test("gives each row its turn's ID and its place in the turn", () => {
    index.indexTranscript(transcript(1, 2));
    const rows = index.rows(conversationId(1));
    expect(rows).toHaveLength(10);
    expect(rows.slice(4, 6)).toEqual([
      { id: `${turnId(1)}:4`, turnId: turnId(1), kind: "reply-text" },
      { id: `${turnId(2)}:0`, turnId: turnId(2), kind: "message" },
    ]);
  });

  test("indexing a chat again replaces what it held", () => {
    index.indexTranscript(transcript(1, 3));
    index.indexTranscript(transcript(1, 1, { title: "Renamed" }));

    expect(index.listChats()).toEqual([expect.objectContaining({ title: "Renamed", turns: 1 })]);
    expect(index.turns(conversationId(1))).toHaveLength(1);
    expect(index.rows(conversationId(1))).toHaveLength(5);
  });

  test("refuses an invalid transcript and keeps what it held", () => {
    index.indexTranscript(transcript(1, 1));
    const repeated = transcript(1, 0, {
      turns: [
        { record: turn(1), rows: [] },
        { record: turn(1), rows: [] },
      ],
    });
    expect(() => index.indexTranscript(repeated)).toThrow("A turn appears more than once.");
    expect(index.turns(conversationId(1))).toHaveLength(1);
  });

  test("a build skips invalid transcripts and repeated IDs, and keeps the rest", () => {
    const skipped = build([
      transcript(1, 1),
      { ...transcript(2, 1), id: "not-an-id" },
      transcript(1, 2),
      "not a transcript",
    ]);

    expect(skipped).toEqual([
      { id: "not-an-id", reason: expect.any(String) },
      { id: conversationId(1), reason: "Another transcript has the same ID." },
      { id: null, reason: expect.any(String) },
    ]);
    expect(index.listChats()).toEqual([
      expect.objectContaining({ id: conversationId(1), turns: 1 }),
    ]);
  });
});
