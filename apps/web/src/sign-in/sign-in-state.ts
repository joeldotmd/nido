import { useSyncExternalStore } from "react";

/** `lost` keeps the open app under the sign-in page, since a tab can hold unsaved text. */
export type SignInState = "unknown" | "signed-in" | "signed-out" | "lost";

let state: SignInState = "unknown";
const listeners = new Set<() => void>();

function change(next: SignInState): void {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
}

export const signInState = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  answered() {
    if (state === "unknown") change("signed-in");
  },
  refused() {
    if (state === "unknown") change("signed-out");
    if (state === "signed-in") change("lost");
  },
  signedIn: () => change("signed-in"),
  reset: () => change("unknown"),
};

export function useSignInState(): SignInState {
  return useSyncExternalStore(signInState.subscribe, signInState.get);
}
