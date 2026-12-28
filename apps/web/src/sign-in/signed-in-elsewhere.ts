import { apiGet } from "@/api/api-client";
import { isSettingsSnapshot } from "@/api/api-guards";

const CHANNEL = "nido-sign-in";

/** Tabs share the session cookie, so the message needs no credentials. */
export function tellOtherTabs(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(null);
  channel.close();
}

/** Confirm the session with the API before resuming. Hidden tabs check when visible again. */
export function onSignedInElsewhere(signedIn: () => void): () => void {
  let stopped = false;
  const ask = () => {
    if (document.visibilityState === "hidden") return;
    apiGet("/v1/settings?client=web", isSettingsSnapshot).then(
      () => {
        if (!stopped) signedIn();
      },
      () => undefined,
    );
  };
  const channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener("message", ask);
  window.addEventListener("focus", ask);
  document.addEventListener("visibilitychange", ask);
  return () => {
    stopped = true;
    channel.close();
    window.removeEventListener("focus", ask);
    document.removeEventListener("visibilitychange", ask);
  };
}
