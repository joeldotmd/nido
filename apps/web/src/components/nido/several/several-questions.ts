import type { ItemSummary } from "@nido/core/content-contract";
import { useSyncExternalStore } from "react";
import type { MoveIfTaken } from "@/api/move-queries";

/** A taken name in a group move, waiting for its answer. The rest of the group waits with it. */
export type SeveralQuestion = {
  key: number;
  item: ItemSummary;
  /** The path that’s taken. */
  to: string;
  /** How many more items in the group have a taken name. */
  others: number;
  returnFocus: HTMLElement | null;
  /** `null` cancels this item and the rest. */
  answer(answer: SeveralAnswer | null): void;
};

export type SeveralAnswer = { choice: MoveIfTaken; forOthers: boolean };

// Keep the question outside the Nest view so the user can answer it after switching back. Each Nest
// runs one change at a time, so it has at most one.
const questions = new Map<string, SeveralQuestion>();
const listeners = new Set<() => void>();
let nextKey = 0;

const changed = () => {
  for (const listener of listeners) listener();
};

export function askSeveral(
  nestId: string,
  question: Omit<SeveralQuestion, "key" | "answer">,
): Promise<SeveralAnswer | null> {
  return new Promise((resolve) => {
    questions.set(nestId, {
      ...question,
      key: nextKey++,
      answer: (answer) => {
        questions.delete(nestId);
        changed();
        resolve(answer);
      },
    });
    changed();
  });
}

export const useSeveralQuestion = (nestId: string) =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => questions.get(nestId) ?? null,
  );

/** Clear questions between tests. */
export function forgetSeveralQuestions(): void {
  questions.clear();
  changed();
}
