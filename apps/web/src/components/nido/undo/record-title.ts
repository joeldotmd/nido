import type { NestSummary } from "@nido/core/content-contract";
import { retitled } from "../move/move-sentences";
import { recordChange } from "./undo-list";

/**
 * Record the saved title for keyboard Undo without showing a toast after every edit. After Undo or
 * Redo, `onChanged` receives the current title first and the previous title second.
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
