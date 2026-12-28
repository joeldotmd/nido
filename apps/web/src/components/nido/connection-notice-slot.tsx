import { useSyncExternalStore } from "react";

/** Slots above message boxes, in the order they mounted. */
let slots: readonly HTMLElement[] = [];
const listeners = new Set<() => void>();

function setSlots(next: readonly HTMLElement[]) {
  slots = next;
  for (const listener of listeners) listener();
}

function addSlot(slot: HTMLDivElement) {
  setSlots([...slots, slot]);
  return () => setSlots(slots.filter((each) => each !== slot));
}

/** Place this directly above each message box. Only the first mounted slot gets the notice. */
export function ConnectionNoticeSlot() {
  // With `contents`, an empty slot takes up no space in a row or column.
  return <div ref={addSlot} className="contents" />;
}

/** Returns the first mounted slot or `null` if none are mounted. */
export function useConnectionNoticeSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => slots[0] ?? null,
  );
}
