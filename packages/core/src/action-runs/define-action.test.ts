import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { ActionInputError, actionFacts, defineAction, runAction } from "./define-action.js";
import { defineWritingAction } from "./define-writing-action.js";
import * as actionRuns from "./index.js";
import { treeAction } from "./tree-action.js";

const context = { folder: "/notes" };

test("writing actions declare a turn and read-only actions omit it", () => {
  const facts = Object.values(actionRuns).flatMap((item) =>
    typeof item === "object" && "facts" in item ? [item.facts] : [],
  );
  expect(facts.length).toBeGreaterThan(10);
  expect(facts.filter(({ changes, turn }) => changes !== (turn !== undefined))).toEqual([]);
});

describe("defineWritingAction", () => {
  let place = "old";
  const moving = defineWritingAction(
    actionFacts("page from file"),
    { input: z.strictObject({ path: z.string() }), output: z.null() },
    async (_input, _context: actionRuns.WritingContext<null>) => {
      place = "made by the action";
      return null;
    },
    ({ path }) => {
      if (place === "gone") throw new Error("The path can't be followed");
      return [`${place}/${path}`];
    },
  );

  test("rechecks paths while waiting and freezes the list when the task starts", async () => {
    const seen: (readonly string[] | undefined)[] = [];
    await runAction(
      moving,
      { path: "a.md" },
      {
        ...context,
        inTurn: async (turn, task) => {
          if (turn.kind !== "alone") throw new Error("Expected the turn to be alone");
          for (place of ["old", "gone", "new"]) seen.push(turn.paths());
          const answer = await task();
          seen.push(turn.paths());
          return answer;
        },
      },
    );
    expect(seen).toEqual([["old/a.md"], [], ["new/a.md"], ["new/a.md"]]);
  });

  test("rejects invalid input before requesting a turn", async () => {
    let asked = false;
    const run = runAction(moving, JSON.parse('{"path": 5}'), {
      ...context,
      inTurn: (_turn, task) => {
        asked = true;
        return task();
      },
    });
    expect(await run.catch((error: unknown) => error)).toBeInstanceOf(ActionInputError);
    expect(asked).toBe(false);
  });
});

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
