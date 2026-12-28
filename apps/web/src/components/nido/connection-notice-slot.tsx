import { useSyncExternalStore } from "react";

/** Track panel visibility without changing the order in which slots mounted. */
let slots: readonly { slot: HTMLElement; visible: boolean }[] = [];
const listeners = new Set<() => void>();

function setSlots(next: typeof slots) {
  slots = next;
  for (const listener of listeners) listener();
}

function addSlot(slot: HTMLDivElement) {
  // With display: contents, the slot has no layout box. Check its parent instead.
  const around = slot.parentElement;
  const isVisible = () => around?.checkVisibility?.() ?? true;
  setSlots([...slots, { slot, visible: isVisible() }]);
  // Watch for size changes because maximizing another panel hides this one without unmounting it.
  const observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          const visible = isVisible();
          if (slots.some((each) => each.slot === slot && each.visible !== visible)) {
            setSlots(slots.map((each) => (each.slot === slot ? { slot, visible } : each)));
          }
        });
  if (around) observer?.observe(around);
  return () => {
    observer?.disconnect();
    setSlots(slots.filter((each) => each.slot !== slot));
  };
}

/** Place a slot directly above each message box. The first visible slot hosts the notice. */
export function ConnectionNoticeSlot() {
  // With `contents`, an empty slot takes up no space in a row or column.
  return <div ref={addSlot} className="contents" />;
}

/** Returns the first visible slot in mount order, or `null` if all slots are hidden or absent. */
export function useConnectionNoticeSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => slots.find(({ visible }) => visible)?.slot ?? null,
  );
}
