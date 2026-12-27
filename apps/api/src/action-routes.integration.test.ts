import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAT_ACTIONS } from "@nido/chats/contract";
import { ACTIONS, type ActionFacts } from "@nido/core/actions";
import type { FastifyInstance } from "fastify";
import { ROUTE_ACTIONS } from "./action-routes.js";
import { createApiApp } from "./app.js";
import { actionsOf, isOpenAction, type ListedRoute } from "./route-actions.js";

let root: string;
let app: FastifyInstance;
let routes: readonly ListedRoute[] = [];

const keysOf = (listed: readonly ListedRoute[]) =>
  listed.map(({ method, url }) => `${method} ${url}`);

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-api-actions-"));
  const homePath = join(root, "nido");
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await writeFile(join(homePath, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  app = await createApiApp({
    homePath,
    accessFolder: join(root, "access"),
    onRoutes: (listed) => (routes = listed),
  });
  // Let the coverage test list missing routes even if the API refuses to start.
  await app.ready().then(undefined, () => undefined);
});

afterAll(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

describe("the actions routes stand for", () => {
  test("covers every route that isn't open", () => {
    const closed = routes.filter(({ action }) => !isOpenAction(action));
    expect(closed.length).toBeGreaterThan(60);
    const missing = closed.filter(({ method, url }) => actionsOf(method, url).length === 0);
    expect({ missingFromRouteActions: keysOf(missing) }).toEqual({ missingFromRouteActions: [] });
  });

  test("names only real routes, and none that is open", () => {
    const closed = new Set(keysOf(routes.filter(({ action }) => !isOpenAction(action))));
    expect(Object.keys(ROUTE_ACTIONS).filter((key) => !closed.has(key))).toEqual([]);
  });

  test("gives a HEAD route the actions of its GET route", () => {
    expect(actionsOf("HEAD", "/v1/home")).toEqual(["home"]);
    expect(actionsOf("GET", "/v1/made-up")).toEqual([]);
  });

  test("names only real actions, and none that changes something for a GET", () => {
    const known = new Map<string, ActionFacts>(
      [...ACTIONS, ...CHAT_ACTIONS].map((action) => [action.name, action]),
    );
    for (const [route, entry] of Object.entries(ROUTE_ACTIONS)) {
      const names = [entry].flat();
      const unknown = names.filter((name) => !known.has(name));
      const changing = route.startsWith("GET ")
        ? names.filter((name) => known.get(name)?.changes)
        : [];
      expect({ route, unknown, changing, empty: names.length === 0 }).toEqual({
        route,
        unknown: [],
        changing: [],
        empty: false,
      });
    }
  });
});
