import { expect, test } from "bun:test";
import { RecordedSenderSchema } from "./change-sender.js";

test("keeps all sender fields and returns null for missing or malformed senders", () => {
  const browser = { kind: "browser", session: "s1", browser: "Safari on iPhone" } as const;
  expect(RecordedSenderSchema.parse(browser)).toEqual(browser);
  expect(RecordedSenderSchema.parse({ kind: "nido-program" })).toEqual({ kind: "nido-program" });
  const app = { kind: "connection", id: "a1", name: "Claude Code" } as const;
  expect(RecordedSenderSchema.parse(app)).toEqual(app);
  const later = { kind: "agent", chat: "c1", for: { person: "p1" } };
  expect(RecordedSenderSchema.parse(later)).toEqual(later);
  for (const other of [undefined, null, {}, "local-owner"]) {
    expect(RecordedSenderSchema.parse(other)).toBe(null);
  }
});
