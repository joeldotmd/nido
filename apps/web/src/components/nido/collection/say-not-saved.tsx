import { toast } from "@nido/ui";
import { MessageLines } from "../MessageLines";
import type { SaveResult } from "./use-item-saves";

/** Show the title with each detail on a separate line below it. */
export function sayLines(title: string, details: readonly string[]) {
  toast.add({
    title,
    description: details.length > 0 ? <MessageLines message={details.join("\n")} /> : undefined,
  });
}

/**
 * If the problem is just an inline hint, put `failed` above it and add a period. `ConnectionNotice`
 * handles lost connections.
 */
export function sayNotSaved(failed: string, result: SaveResult) {
  if (result.saved || result.problem === null) return;
  const [first = "", ...details] = result.problem.split("\n");
  if (details.length > 0 || first === failed) return sayLines(first, details);
  sayLines(failed, [first.endsWith(".") ? first : `${first}.`]);
}
