import { sayLines } from "./say-not-saved";
import type { PropertyChangeAnswer } from "./use-property-changes";

/**
 * Report how many pages the change skipped. For a deletion, `deleted` identifies whether `name` was
 * a property or a choice.
 */
export function saySkipped(
  answer: PropertyChangeAnswer,
  name: string,
  deleted?: "property" | "choice",
) {
  const skipped = answer?.status === "saved" && "skipped" in answer ? answer.skipped.length : 0;
  if (skipped === 0) return;
  const done = deleted
    ? `The ${deleted} “${name}” was deleted.`
    : `The change to “${name}” was saved.`;
  sayLines(done, [skipped === 1 ? "One page skipped." : `${skipped} pages skipped.`]);
}
