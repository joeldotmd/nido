import { describe, expect, test } from "bun:test";
import { ChatSearchAnswerSchema, ChatsLimits, type ChatsEvent } from "../../contract";
import { isChatSearchAnswer } from "../../contract/guards";
import type { TranscriptRow, TranscriptTurn } from "../transcript/format";
import { searchChat } from "./chat-search";

const thread = "CONV-0123456789abcdef01234567";
const turnId = (n: number) => `0193a2b0-0000-7000-8000-00000000000${n}`;

function turn(n: number, rows: TranscriptRow[], running = false): TranscriptTurn {
  return {
    record: {
      id: turnId(n),
      parent: null,
      agent: "claude-code",
      adapterVersion: null,
      model: null,
      effort: null,
      mode: null,
      status: running ? "running" : "finished",
      startedAt: "2026-12-01T10:00:00Z",
      endedAt: running ? null : "2026-12-01T10:01:00Z",
      stopReason: null,
      context: null,
      cost: null,
      files: [],
      editOf: null,
    },
    agentName: "Claude Code",
    rows,
  };
}

const message = (text: string): TranscriptRow => ({ kind: "message", text });
const reply = (text: string): TranscriptRow => ({ kind: "reply-text", text });

function search(turns: TranscriptTurn[], q: string, after = 0, events: ChatsEvent[] = []) {
  const head = {
    id: thread,
    title: "Chat",
    folder: "~/work",
    createdAt: "2026-12-01T10:00:00Z",
    archived: false,
  };
  const answer = searchChat({ transcript: { head, turns }, events, seq: 0 }, { q, after });
  expect(ChatSearchAnswerSchema.safeParse(answer).success).toBe(true);
  expect(isChatSearchAnswer(answer)).toBe(true);
  return answer;
}

/** The words each match marks in its piece of text. */
const marked = (answer: ReturnType<typeof search>) =>
  answer.matches.map(({ text, start, length }) => text.slice(start, start + length));

describe("searchChat", () => {
  test("finds messages and reply text across turns in order, and no steps", () => {
    const answer = search(
      [
        turn(1, [
          message("Fix the login"),
          { kind: "step", title: "Read login.ts" },
          reply("The login page and the login test pass."),
        ]),
        turn(2, [message("Thanks"), reply("Login is done.")]),
      ],
      "login",
    );
    expect(answer.total).toBe(4);
    expect(answer.matches.map(({ itemId, place }) => [itemId, place])).toEqual([
      [`${turnId(1)}:0`, 0],
      [`${turnId(1)}:2`, 0],
      [`${turnId(1)}:2`, 1],
      [`${turnId(2)}:1`, 0],
    ]);
    expect(marked(answer)).toEqual(["login", "login", "login", "Login"]);
  });

  test("ignores case and accents, and marks the text as it was written", () => {
    const decomposed = "re\u0301sume\u0301";
    const turns = [turn(1, [message(`RÉSUMÉ, ${decomposed} or resume`), reply("ΟΔΟΣ, Straße 👍")])];
    expect(marked(search(turns, "résumé"))).toEqual(["RÉSUMÉ", decomposed, "resume"]);
    expect(marked(search(turns, "οδοσ"))).toEqual(["ΟΔΟΣ"]);
    expect(marked(search(turns, "straße 👍"))).toEqual(["Straße 👍"]);
    // Marks that make another letter still count.
    expect(search([turn(1, [message("かき")])], "が").total).toBe(0);
  });

  test("finds Korean text typed as separate Jamo", () => {
    const decomposed = "한국어".normalize("NFD");
    const answer = search(
      [turn(1, [message(`파일 ${decomposed}.pdf`), reply("한국어")])],
      "한국어",
    );
    expect(answer.total).toBe(2);
    expect(marked(answer)).toEqual([decomposed, "한국어"]);
    expect(search([turn(1, [message(decomposed)])], decomposed).matches).toHaveLength(1);
  });

  test("takes the words as typed, spaces and signs included", () => {
    const turns = [turn(1, [message("a.b a+b  a b")])];
    expect(search(turns, "a.b").total).toBe(1);
    expect(search(turns, "a b").total).toBe(1);
    expect(search(turns, "nothing like it")).toEqual({ total: 0, matches: [] });
  });

  test("counts every match, and gives them a part at a time", () => {
    const turns = [
      turn(1, [message("x".repeat(150))]),
      turn(2, [message("x".repeat(100)), reply("x")]),
    ];
    const first = search(turns, "x");
    expect([first.total, first.matches.length]).toEqual([251, ChatsLimits.searchMatches]);
    const rest = search(turns, "x", ChatsLimits.searchMatches);
    expect([rest.total, rest.matches.length]).toEqual([251, 51]);
    expect(rest.matches[0]).toMatchObject({ itemId: `${turnId(2)}:0`, place: 50 });
    expect(rest.matches.at(-1)).toMatchObject({ itemId: `${turnId(2)}:1`, place: 0 });
  });

  test("cuts a long text around the match, never through a character", () => {
    const answer = search(
      [turn(1, [message(`${"👍".repeat(99)}a here ${"👍".repeat(99)}`)])],
      "here",
    );
    expect(marked(answer)).toEqual(["here"]);
    expect(answer.matches[0]?.text.length).toBeLessThan(ChatsLimits.searchTextChars + 10);
    expect(answer.matches[0]?.text.isWellFormed()).toBe(true);
  });

  test("cuts a match longer than one answer may hold", () => {
    const marks = "e" + "\u0301".repeat(3_000);
    const [match] = search([turn(1, [message(marks)])], "e").matches;
    expect(match).toMatchObject({ start: 0, length: match?.text.length });
  });

  test("finds text of the running reply that isn't in the transcript yet", () => {
    const id = `${turnId(1)}:1`;
    const events: ChatsEvent[] = [
      {
        thread,
        seq: 1,
        type: "item",
        item: { id, turnId: turnId(1), kind: "reply-text", text: "" },
      },
      { thread, seq: 2, type: "text", itemId: id, append: "Work" },
      { thread, seq: 3, type: "text", itemId: id, append: "ing on it" },
    ];
    const answer = search([turn(1, [message("Hi")], true)], "working", 0, events);
    expect(answer.matches.map(({ itemId }) => itemId)).toEqual([id]);
  });

  test("answers a large chat with one match per word quickly", () => {
    const text = "word ".repeat(40_000);
    const started = performance.now();
    const answer = search([turn(1, [message(text), reply(text), reply(text)])], "word", 100_000);
    expect(answer.total).toBe(120_000);
    // Generous, for a slow CI runner: work that grows with the square of the text takes minutes.
    expect(performance.now() - started).toBeLessThan(4_000);
  });
});
