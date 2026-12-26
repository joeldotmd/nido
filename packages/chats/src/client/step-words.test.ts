import { describe, expect, test } from "bun:test";
import type { TimelineItem } from "../contract";
import { stepLine, stepWords, thinkingWords } from "./step-words";

type StepItem = Extract<TimelineItem, { kind: "step" }>;

const start = "2026-12-20T09:00:00.000Z";

function step(change: Partial<StepItem>): StepItem {
  return {
    id: "T:1",
    turnId: "T",
    kind: "step",
    stepKind: "read",
    title: "Read src/price.ts",
    status: "finished",
    startedAt: start,
    endedAt: "2026-12-20T09:00:02.400Z",
    ...change,
  };
}

describe("stepWords", () => {
  test.each([
    ["think", "Thinking", "Thought", ""],
    ["search", "Grep total", "Searched", "total"],
    ["read", "Read src/price.ts", "Read", "src/price.ts"],
    ["edit", "Edit src/price.ts", "Edited", "src/price.ts"],
    ["edit", "Write notes.md", "Edited", "notes.md"],
    ["execute", "ls -la src", "Ran", "ls -la src"],
    ["fetch", "Fetch https://example.com", "Fetched", "https://example.com"],
    ["fetch", 'Search "nido release notes"', "Fetched", '"nido release notes"'],
  ] as const)("a finished %s step titled %p says %p %p", (stepKind, title, verb, detail) => {
    expect(stepWords(step({ stepKind, title }))).toEqual({
      verb,
      detail,
      mark: "done",
      time: { text: "2s", spoken: "2 seconds" },
    });
  });

  test("a command keeps its own first word", () => {
    expect(stepWords(step({ stepKind: "execute", title: "grep -rn total src" })).detail).toBe(
      "grep -rn total src",
    );
  });

  test("a title that is only the agent's verb leaves no detail", () => {
    const words = stepWords(step({ stepKind: "edit", title: "Edit", status: "running" }));
    expect(words).toMatchObject({ verb: "Editing", detail: "" });
    expect(stepLine({ stepKind: "edit", title: "Edit", status: "finished" })).toBe("Edited");
  });

  test.each(["delete", "move", "switch-mode", "other"] as const)(
    "a %s step has no verb and shows the agent's title",
    (stepKind) => {
      const words = stepWords(step({ stepKind, title: "ToolSearch" }));
      expect(words.verb).toBeNull();
      expect(words.detail).toBe("ToolSearch");
    },
  );

  test.each(["running", "pending"] as const)(
    "a %s step says what it does now, with no mark and no time",
    (status) => {
      expect(
        stepWords(step({ stepKind: "execute", title: "bun test", status, endedAt: null })),
      ).toEqual({ verb: "Running", detail: "bun test", mark: null, time: null });
    },
  );

  test("a failed step and a stopped step keep the past verb, with their mark", () => {
    expect(stepWords(step({ status: "failed" })).mark).toBe("failed");
    const stopped = stepWords(step({ stepKind: "execute", title: "bun dev", status: "stopped" }));
    expect(stopped).toMatchObject({ verb: "Ran", mark: "stopped" });
  });

  test("a step whose permission request is open waits, with the agent's whole title", () => {
    expect(
      stepWords(
        step({ stepKind: "execute", title: "rm -rf build", status: "waiting", endedAt: null }),
      ),
    ).toEqual({ verb: "Waiting for permission", detail: "rm -rf build", mark: null, time: null });
    expect(
      stepWords(step({ stepKind: "edit", title: "Edit .env", status: "waiting" })).detail,
    ).toBe("Edit .env");
  });

  test("a step under a second shows no time; a long one shows minutes and seconds", () => {
    expect(stepWords(step({ endedAt: "2026-12-20T09:00:00.900Z" })).time).toBeNull();
    expect(stepWords(step({ endedAt: "2026-12-20T09:01:30.000Z" })).time).toEqual({
      text: "1m 30s",
      spoken: "1 minute 30 seconds",
    });
  });
});

describe("stepLine", () => {
  test("says what the row says once done", () => {
    expect(stepLine({ stepKind: "read", title: "Read src/price.ts", status: "finished" })).toBe(
      "Read src/price.ts",
    );
    expect(stepLine({ stepKind: "execute", title: "bun test", status: "finished" })).toBe(
      "Ran bun test",
    );
    expect(stepLine({ stepKind: "edit", title: "Edit answer.ts", status: "finished" })).toBe(
      "Edited answer.ts",
    );
    expect(stepLine({ stepKind: "other", title: "ToolSearch", status: "finished" })).toBe(
      "ToolSearch",
    );
  });

  test("a denied step never ran, so its line is the agent's title alone", () => {
    expect(stepLine({ stepKind: "execute", title: "rm -rf build", status: "denied" })).toBe(
      "rm -rf build",
    );
    expect(stepLine({ stepKind: "edit", title: "Edit .env", status: "denied" })).toBe("Edit .env");
  });
});

describe("thinkingWords", () => {
  const thought = (endedAt: string | null): Extract<TimelineItem, { kind: "thinking" }> => ({
    id: "T:thinking-1",
    turnId: "T",
    kind: "thinking",
    text: "Look at the redirect first.",
    startedAt: start,
    endedAt,
  });

  test("says Thinking, with no time, while the agent thinks", () => {
    expect(thinkingWords(thought(null))).toEqual({ verb: "Thinking", time: null });
  });

  test("says Thought and how long it took", () => {
    expect(thinkingWords(thought("2026-12-20T09:00:06.200Z"))).toEqual({
      verb: "Thought",
      time: { text: "6s", spoken: "6 seconds" },
    });
  });

  test("says Thought with no time under a second", () => {
    expect(thinkingWords(thought("2026-12-20T09:00:00.900Z"))).toEqual({
      verb: "Thought",
      time: null,
    });
  });
});
