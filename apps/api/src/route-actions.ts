import type { FastifyInstance } from "fastify";

const OPEN_ACTIONS = ["open.health", "open.sign-in", "open.web-app"] as const;

export type RouteAction =
  | (typeof OPEN_ACTIONS)[number]
  | "home.read"
  | "content.read"
  | "content.create"
  | "content.edit"
  | "content.move"
  | "content.trash"
  | "content.delete"
  | "content.undo"
  | "settings.read"
  | "settings.change"
  | "devices.read"
  | "devices.add"
  | "devices.sign-out"
  | "chats.read"
  | "chats.change"
  | "agents.read"
  | "agents.install";

declare module "fastify" {
  interface FastifyContextConfig {
    action?: RouteAction;
  }
}

export function routeAction(action: RouteAction): { config: { action: RouteAction } } {
  return { config: { action } };
}

export const isOpenAction = (action: RouteAction | undefined): boolean =>
  OPEN_ACTIONS.some((open) => open === action);

export type ListedRoute = { method: string; url: string; action: RouteAction | undefined };

export function requireRouteActions(
  app: FastifyInstance,
  onList?: (routes: readonly ListedRoute[]) => void,
): void {
  const routes: { url: string; method: string | string[]; config?: { action?: RouteAction } }[] =
    [];
  app.addHook("onRoute", (route) => {
    routes.push(route);
  });
  // A plugin can still set the action in its own onRoute hook after ours has run.
  app.addHook("onReady", async () => {
    const listed = routes.flatMap(({ url, method, config }) =>
      [method].flat().map((one) => ({ method: one, url, action: config?.action })),
    );
    onList?.(listed);
    const missing = listed.filter(({ action }) => action === undefined);
    if (missing.length === 0) return;
    const names = missing.map(({ method, url }) => `\`${method} ${url}\``).join(", ");
    throw new Error(`Unable to start the API: no action stated for ${names}.`);
  });
}
