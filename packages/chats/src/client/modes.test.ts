import { describe, expect, test } from "bun:test";
import type { AgentOptionsAnswer } from "../contract";
import { claudeCodeModes } from "../server/agents/claude-code";
import { currentMode, nextMode } from "./modes";

const modes = claudeCodeModes.map((mode) => ({ ...mode, description: null }));
const options: AgentOptionsAnswer = { model: null, models: [], mode: "default", modes, recent: [] };
const named = (id: string) => currentMode(options, id);

describe("currentMode", () => {
  test("uses the reported mode when the chosen mode is missing or unavailable", () => {
    expect(currentMode(options, "plan")?.id).toBe("plan");
    expect(currentMode(options, "gone")?.id).toBe("default");
    expect(currentMode(options, null)?.id).toBe("default");
    expect(currentMode({ ...options, mode: null }, null)).toBeNull();
  });
});

describe("nextMode", () => {
  test("wraps around in the agent's order and skips risky modes", () => {
    const order = ["default", "acceptEdits", "plan", "auto"];
    expect(order.map((id) => nextMode(modes, named(id))?.id)).toEqual([
      "acceptEdits",
      "plan",
      "auto",
      "default",
    ]);
    expect(nextMode(modes, named("bypassPermissions"))?.id).toBe("default");
  });

  test("starts with the first eligible mode when the current mode is unknown", () => {
    expect(nextMode(modes, null)?.id).toBe("default");
  });

  test("returns null when there is no other eligible mode", () => {
    expect(nextMode([], null)).toBeNull();
    expect(nextMode(modes.slice(0, 1), named("default"))).toBeNull();
  });
});
