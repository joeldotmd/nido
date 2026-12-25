import { isDemoState } from "./demo-states";
import { showDemoState, startDemoWorker } from "./demo-worker";

/**
 * Starts the demo worker for `/demo`, so its pages get the demo answers and never a real Nest's.
 * `?demo-state=slow|error|offline` shows that state instead.
 */
export async function startDemo(): Promise<void> {
  await startDemoWorker({
    serviceWorker: { url: "/mockServiceWorker.js", options: { scope: "/demo" } },
  });
  const state = new URLSearchParams(window.location.search).get("demo-state");
  showDemoState(isDemoState(state) ? state : undefined);
}
