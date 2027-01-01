import type { ItemSummary } from "@nido/core/content-contract";
import { useSyncExternalStore } from "react";
import type { MoveIfTaken } from "@/api/move-queries";

/** Pause the group move until the user decides what to do about this name conflict. */
export type SeveralQuestion = {
  key: number;
  item: ItemSummary;
  /** The destination path already in use. */
  to: string;
  /** The number of additional items whose names conflict. */
  others: number;
  returnFocus: HTMLElement | null;
  /** `null` cancels this item and the rest. */
  answer(answer: SeveralAnswer | null): void;
};

export type SeveralAnswer = { choice: MoveIfTaken; forOthers: boolean };

// Store the question outside the view so it survives a switch to another Nest. Each Nest runs one
// change at a time, so only one question can be open per Nest.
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
