import type { z } from "zod";
import type { ActionFacts } from "../actions/index.js";
import type { ManyTurnsContext, WritingContext } from "./context.js";
import { defineAction, type Action } from "./define-action.js";

/**
 * Define an action that changes files. Each client must supply `inTurn` to decide how the action
 * waits for other changes. `runAction` validates the input before the action requests a turn.
 *
 * For an `alone` turn, supply `paths` to list the paths the action moves or creates relative to
 * the context's `folder`. The queue rechecks them while the action waits. Once the task starts,
 * the list stays fixed so creating a folder can't change it. If the action can't know its paths
 * beforehand, return `undefined` to wait for all uploads.
 */
export function defineWritingAction<
  Input extends z.ZodType,
  Output extends z.ZodType,
  Context extends WritingContext<z.output<Output>>,
>(
  facts: ActionFacts,
  schemas: { input: Input; output: Output },
  run: Action<Input, Output, Context>["run"],
  paths?: (input: z.output<Input>, context: Context) => readonly string[] | undefined,
): Action<Input, Output, Context> {
  if (facts.turn !== (paths ? "alone" : "together")) {
    throw new Error(
      `"${facts.name}" needs a turn. Pass paths for "alone" and omit them for "together".`,
    );
  }
  if (!paths) {
    return defineAction(facts, schemas, (input, context: Context) =>
      context.inTurn({ kind: "together" }, () => run(input, context)),
    );
  }
  return defineAction(facts, schemas, (input, context: Context) => {
    // If a path can't be resolved, let the action report the error.
    const pathsNow = () => {
      try {
        return paths(input, context);
      } catch {
        return [];
      }
    };
    let started: { paths: readonly string[] | undefined } | null = null;
    return context.inTurn(
      { kind: "alone", paths: () => (started ? started.paths : pathsNow()) },
      () => {
        started = { paths: pathsNow() };
        return run(input, context);
      },
    );
  });
}

/**
 * Use `receive` for uploads and `steps` for actions that take one turn after another.
 * A single `alone` turn would make every save in the Nest wait for the whole action.
 * Call `context.inTurn` from `run` for each turn. Only uploads may nest turns.
 */
export function defineManyTurnsAction<
  Input extends z.ZodType,
  Output extends z.ZodType,
  Context extends ManyTurnsContext,
>(
  facts: ActionFacts,
  schemas: { input: Input; output: Output },
  run: Action<Input, Output, Context>["run"],
): Action<Input, Output, Context> {
  if (facts.turn !== "receive" && facts.turn !== "steps") {
    throw new Error(
      `Use \`defineWritingAction\` for "${facts.name}" unless its turn is "receive" or "steps".`,
    );
  }
  return defineAction(facts, schemas, run);
}
