import { useSyncExternalStore, type ReactNode } from "react";

// Storybook unmounts a story when the next one starts. The last story in a file
// has no successor, so story-cleanup.ts closes the gate to unmount it.
// Otherwise an open popup can keep the whole document alive through Floating UI’s
// scroll and resize listeners on the parent page.
let closed = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Unmounts the story shown inside every `StoryGate`. */
export function closeStoryGates() {
  closed = true;
  for (const listener of listeners) listener();
}

/** Shows its story until `closeStoryGates` runs. */
export function StoryGate({ children }: { children: ReactNode }) {
  const isClosed = useSyncExternalStore(subscribe, () => closed);
  return isClosed ? null : children;
}
