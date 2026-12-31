import type { NestSummary } from "@nido/core/content-contract";
import { retitled } from "../move/move-sentences";
import { recordChange } from "./undo-list";

/**
 * Record a saved page title for keyboard Undo. Showing a toast after every title edit would
 * interrupt writing. `onChanged` gets the title before and after each Undo or Redo.
 */
export function recordTitle(
  nest: Pick<NestSummary, "id" | "displayName">,
  { changeId, from, to }: { changeId: string; from: string; to: string },
  onChanged: (now: string, before: string) => void,
): void {
  recordChange({
    nestId: nest.id,
    changeId,
    toastId: `title-${changeId}`,
    text: retitled(from, to),
    undoneText: retitled(to, from),
    original: { kind: "title", from, to, nestName: nest.displayName },
    onDone: (label) => (label === "Undo" ? onChanged(from, to) : onChanged(to, from)),
  });
}
