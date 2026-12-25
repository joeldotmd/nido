import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const action: unknown = Bun.YAML.parse(
  readFileSync(path.join(root, ".github/actions/check/action.yml"), "utf8"),
);

function steps(): Record<string, unknown>[] {
  if (typeof action !== "object" || action === null || !("runs" in action)) return [];
  const runs = action.runs;
  if (typeof runs !== "object" || runs === null || !("steps" in runs)) return [];
  const list = runs.steps;
  if (!Array.isArray(list)) return [];
  return list.filter((step): step is Record<string, unknown> => typeof step === "object");
}

describe("CI runner diagnostics", () => {
  test("only Linux jobs log the CPU count and system load", () => {
    const shown = steps().find((step) => String(step.run).includes("nproc"));
    expect(shown?.if).toBe("runner.os == 'Linux'");
    expect(String(shown?.run)).toContain("uptime");
  });
});
