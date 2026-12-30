import { toast } from "@nido/ui";
import { choiceNotSaved, maybeNotSaved, notSaved, VALUE_REFUSED } from "./field-sentences";
import type { SaveResult } from "./use-item-saves";

/** What to add below a title that says the change to `name` wasn't saved, if anything. */
function reasonBelow(name: string, problem: string): string | undefined {
  if (problem === notSaved(name) || problem === choiceNotSaved(name)) return "Try again.";
  const repeats = [notSaved(name, false), choiceNotSaved(name, false), VALUE_REFUSED];
  return repeats.includes(problem) ? undefined : problem;
}

/** Report a failed change to `name`. A lost connection shows only in `ConnectionNotice`. */
export function sayNotSaved(name: string, result: SaveResult) {
  if (result.saved || result.problem === null) return;
  if (result.mayBeSaved) toast.add({ title: maybeNotSaved(name) });
  else {
    toast.add({
      title: `The change to “${name}” wasn't saved.`,
      description: reasonBelow(name, result.problem),
    });
  }
}
