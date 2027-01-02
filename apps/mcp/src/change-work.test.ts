import { expect, test } from "bun:test";
import { recoverAction } from "@nido/core";
import { startChange } from "./change-process.js";
import { ChangeWorkSchema } from "./change-work.js";

const move = {
  action: "move",
  nestRoot: "/nest",
  startBy: 1,
  input: { previewId: "1" },
  sender: { kind: "connection", id: "1", name: "garden-app" },
  plan: {
    schema: "nido.transfer-plan.v1",
    id: "1",
    operation: "move",
    status: "ready",
    source: null,
    sourceRootPath: "/nest",
    sourcePath: "seeds",
    targetRootPath: "/nest",
    targetPath: "done/seeds",
    nestRootPath: "/nest",
    snapshot: null,
    conflicts: [],
    replacesTarget: true,
    requiresConfirmation: true,
  },
};

test("preserves every field in the move plan when parsing a change", () => {
  expect(ChangeWorkSchema.parse(move)).toMatchObject({ plan: move.plan });
});

test("rejects changes with an invalid move plan, sender, or action", () => {
  const { targetPath: _, ...withoutTarget } = move.plan;
  for (const change of [
    { plan: withoutTarget },
    { plan: { ...move.plan, operation: "copy" } },
    { sender: { kind: "browser" } },
    { action: "delete" },
  ])
    expect(ChangeWorkSchema.safeParse({ ...move, ...change }).success).toBe(false);
});

test("rejects an invalid change before starting the child process", () => {
  let hasEnded = false;
  const start = () =>
    startChange(
      { action: "recover", nestRoot: "/nest", startBy: NaN, input: { id: "1" }, sourceNest: null },
      recoverAction.output,
      async () => {
        hasEnded = true;
      },
    );
  expect(start).toThrow();
  expect(hasEnded).toBe(false);
});
