import type { RequestHandler } from "msw";
import { setupWorker, type StartOptions } from "msw/browser";
import { HttpNetworkFrame } from "msw/experimental";
import { demoHandlers } from "./demo-handlers";
import { demoStateHandlers, type DemoState } from "./demo-states";

const worker = setupWorker(...demoHandlers);
let started: Promise<unknown> | undefined;

/**
 * Starts once per page. A `/v1` request the demo has no answer for gets a 500, so nothing reaches a
 * real Nest by mistake; the page's own files go through. `serviceWorker` limits the worker to part
 * of the site, as `/demo` does.
 */
export function startDemoWorker({
  serviceWorker,
}: Pick<StartOptions, "serviceWorker"> = {}): Promise<unknown> {
  started ??= worker.start({
    serviceWorker,
    quiet: true,
    onUnhandledFrame({ frame }) {
      if (!(frame instanceof HttpNetworkFrame)) return;
      const { request } = frame.data;
      if (!new URL(request.url).pathname.startsWith("/v1/")) return;
      // Mock Service Worker answers a thrown error with a 500 that carries its message.
      throw new Error(`The demo has no answer for ${request.method} ${request.url}.`);
    },
  });
  return started;
}

/**
 * Shows `state`, or the recorded answers again without one. `handlers` come first, and one that
 * returns nothing leaves the request to the others.
 */
export function showDemoState(
  state: DemoState | undefined,
  handlers: readonly RequestHandler[] = [],
): void {
  worker.resetHandlers();
  worker.use(...handlers, ...(state ? demoStateHandlers(state) : []));
}
