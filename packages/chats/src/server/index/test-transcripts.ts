// Transcripts for the index's tests, as the transcript reader gives them.
import type { IndexedTranscript, IndexedTurn } from "./records";

export const turnId = (n: number) => `0193a3f0-7c4e-7a10-8000-${String(n).padStart(12, "0")}`;

export const conversationId = (n: number) => `CONV-${String(n).padStart(24, "0")}`;

export function turn(n: number, overrides: Partial<IndexedTurn> = {}): IndexedTurn {
  return {
    id: turnId(n),
    parent: n > 1 ? turnId(n - 1) : null,
    agent: "claude-code",
    adapterVersion: "0.112.0",
    model: "Opus 5.5",
    effort: "high",
    mode: null,
    status: "finished",
    startedAt: `2026-12-01T14:0${n}:00Z`,
    endedAt: `2026-12-01T14:0${n}:30Z`,
    stopReason: "end_turn",
    context: { used: 12_000, size: 200_000 },
    cost: { amount: 0.25, currency: "USD" },
    files: [{ path: "src/login.ts", added: 4, removed: 1 }],
    editOf: null,
    ...overrides,
  };
}

/** A chat with `turns` turns; each has a message, a reply, two steps and more reply text. */
export function transcript(
  n: number,
  turns: number,
  overrides: Partial<IndexedTranscript> = {},
): IndexedTranscript {
  return {
    id: conversationId(n),
    title: `Chat ${n}`,
    folder: "~/code/shop-web",
    createdAt: "2026-12-01T14:00:00Z",
    archived: false,
    turns: Array.from({ length: turns }, (_, index) => ({
      record: turn(index + 1),
      rows: ["message", "reply-text", "step", "step", "reply-text"],
    })),
    ...overrides,
  };
}
