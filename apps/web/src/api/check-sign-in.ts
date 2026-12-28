import { signInState } from "@/sign-in/sign-in-state";
import { apiGet } from "./api-client";
import { isSettingsSnapshot } from "./api-guards";

let checking: Promise<void> | null = null;

/** A browser's `EventSource` doesn't say why it failed, so a normal request finds out. */
export function checkSignIn(): Promise<void> {
  const state = signInState.get();
  if (state === "signed-out" || state === "lost") return Promise.resolve();
  checking ??= apiGet("/v1/settings?client=web", isSettingsSnapshot)
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      checking = null;
    });
  return checking;
}
