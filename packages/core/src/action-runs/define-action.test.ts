import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { ActionInputError, actionFacts, defineAction, runAction } from "./define-action.js";
import { treeAction } from "./tree-action.js";

const context = { folder: "/notes" };

async function refusal(json: string): Promise<unknown> {
  return runAction(treeAction, JSON.parse(json), context).catch((error: unknown) => error);
}

describe("runAction", () => {
  test.each([
    ['{"path": 5}', "path"],
    ['{"path": ".", "depth": -1}', "depth"],
    ['{"path": ".", "depth": 1.5}', "depth"],
    ['{"path": ".", "types": ["page", "photo"]}', "types.1"],
    ['{"path": ".", "folder": "/"}', "folder"],
    ["{}", "path"],
    ["7", ""],
  ])("rejects %s and reports where the input is invalid", async (json, field) => {
    const error = await refusal(json);
    if (!(error instanceof ActionInputError)) throw error;
    expect(error.action).toBe("tree");
    expect(error.problems.map((problem) => problem.field)).toEqual([field]);
    expect(error.message).toContain(error.problems[0]!.reason);
  });

  test("preserves the action's original error", async () => {
    const failure = new Error("The folder is gone");
    const failing = defineAction(
      actionFacts("inspect"),
      { input: z.strictObject({}), output: z.null() },
      async () => {
        throw failure;
      },
    );
    expect(await runAction(failing, {}, context).catch((error: unknown) => error)).toBe(failure);
  });
});
