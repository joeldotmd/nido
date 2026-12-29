import type { FastifyInstance } from "fastify";
import { ROUTE_ACTIONS, type RouteAction } from "./action-routes.js";

const OPEN_ACTIONS = ["open.health", "open.sign-in", "open.web-app"] as const;

export type OpenAction = (typeof OPEN_ACTIONS)[number];

declare module "fastify" {
  interface FastifyContextConfig {
    action?: OpenAction;
  }
}

/** Only health, sign-in, and Web files can skip the sender check. */
export function routeAction(action: OpenAction): { config: { action: OpenAction } } {
  return { config: { action } };
}

export const isOpenAction = (action: OpenAction | undefined): boolean =>
  OPEN_ACTIONS.some((open) => open === action);

/** Look up the route by method and URL pattern. HEAD uses the GET entry. */
export function actionsOf(method: string, url: string): readonly RouteAction[] {
  const key = `${method === "HEAD" ? "GET" : method} ${url}`;
  return Object.hasOwn(ROUTE_ACTIONS, key) ? [ROUTE_ACTIONS[key] ?? []].flat() : [];
}

export type ListedRoute = { method: string; url: string; action: OpenAction | undefined };

export function requireRouteActions(
  app: FastifyInstance,
  onList?: (routes: readonly ListedRoute[]) => void,
): void {
  const routes: { url: string; method: string | string[]; config?: { action?: OpenAction } }[] = [];
  app.addHook("onRoute", (route) => {
    routes.push(route);
  });
  // A plugin can still set the action in its own onRoute hook after ours has run.
  app.addHook("onReady", async () => {
    const listed = routes.flatMap(({ url, method, config }) =>
      [method].flat().map((one) => ({ method: one, url, action: config?.action })),
    );
    onList?.(listed);
    const missing = listed.filter(
      ({ method, url, action }) => !isOpenAction(action) && actionsOf(method, url).length === 0,
    );
    if (missing.length === 0) return;
    const names = missing.map(({ method, url }) => `\`${method} ${url}\``).join(", ");
    throw new Error(`Unable to start the API: no action stated for ${names}.`);
  });
}
