import type { ApiErrorBody } from "@nido/core/content-contract";
import { delay, http, HttpResponse } from "msw";

/** States a demo or a story can show instead of the recorded answers. */
export const DEMO_STATES = ["slow", "error", "offline"] as const;
export type DemoState = (typeof DEMO_STATES)[number];

export const isDemoState = (value: unknown): value is DemoState =>
  DEMO_STATES.some((state) => state === value);

const answers: Record<DemoState, () => Promise<Response> | Response> = {
  // Never answers, so loading states stay on screen.
  slow: async () => {
    await delay("infinite");
    return HttpResponse.json(null);
  },
  error: () =>
    // The real API's answer to an unexpected failure.
    HttpResponse.json<ApiErrorBody>({ error: { code: "internal-error" } }, { status: 500 }),
  offline: () => HttpResponse.error(),
};

/** Handlers that answer every Nest-content request in `state`; settings still pass through. */
export function demoStateHandlers(state: DemoState) {
  return ["/v1/nests*", "/v1/items*"].map((route) => http.all(route, answers[state]));
}
