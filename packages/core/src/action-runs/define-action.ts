import type { z } from "zod";
import { ACTIONS, type ActionFacts, type ActionName } from "../actions/index.js";
import type { ActionContext } from "./context.js";

export type Action<
  Input extends z.ZodType,
  Output extends z.ZodType,
  Context extends ActionContext,
> = {
  facts: ActionFacts;
  input: Input;
  /** Only tests check answers against this schema. */
  output: Output;
  run: (input: z.output<Input>, context: Context) => Promise<z.output<Output>>;
};

export type ActionInputProblem = {
  /** A field path such as `types.0`. An empty string means the entire input. */
  field: string;
  reason: string;
};

export class ActionInputError extends Error {
  readonly action: string;
  readonly problems: readonly ActionInputProblem[];

  constructor(action: string, problems: readonly ActionInputProblem[]) {
    const reasons = problems.map(({ field, reason }) => (field ? `${field}: ${reason}` : reason));
    super(`Unable to run "${action}". Check the input:\n${reasons.join("\n")}`);
    this.name = "ActionInputError";
    this.action = action;
    this.problems = problems;
  }
}

export function actionFacts(name: ActionName): ActionFacts {
  const facts = ACTIONS.find((action) => action.name === name);
  if (!facts) throw new Error(`Unknown action: ${name}`);
  return facts;
}

export function defineAction<
  Input extends z.ZodType,
  Output extends z.ZodType,
  Context extends ActionContext,
>(
  facts: ActionFacts,
  { input, output }: { input: Input; output: Output },
  run: Action<Input, Output, Context>["run"],
): Action<Input, Output, Context> {
  return { facts, input, output, run };
}

function inputProblems(error: z.ZodError): ActionInputProblem[] {
  return error.issues.flatMap((issue) => {
    const path = issue.path.map(String);
    if (issue.code === "unrecognized_keys") {
      return issue.keys.map((key) => ({
        field: [...path, key].join("."),
        reason: "Remove this field. The action doesn't accept it.",
      }));
    }
    return [{ field: path.join("."), reason: issue.message }];
  });
}

/** Errors from the action pass through unchanged. */
export async function runAction<
  Input extends z.ZodType,
  Output extends z.ZodType,
  Context extends ActionContext,
>(
  action: Action<Input, Output, Context>,
  input: z.input<Input>,
  context: Context,
): Promise<z.output<Output>> {
  const checked = action.input.safeParse(input);
  if (!checked.success) {
    throw new ActionInputError(action.facts.name, inputProblems(checked.error));
  }
  return action.run(checked.data, context);
}
