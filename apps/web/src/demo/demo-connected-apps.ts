import type { ConnectedApp } from "@nido/core/content-contract";
import { http, HttpResponse } from "msw";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const demoConnectedApps = (now = Date.now()): ConnectedApp[] => [
  {
    id: "demo-chatgpt",
    name: "ChatGPT",
    runsIn: "signed-in",
    connectedAt: now - 30 * DAY_MS,
    // The page counts from the start of the current minute.
    lastUsedAt: now - (now % MINUTE_MS) - 5 * MINUTE_MS,
    changes: "allowed",
  },
  {
    id: "demo-claude",
    name: "Claude",
    runsIn: "signed-in",
    connectedAt: now - DAY_MS,
    lastUsedAt: null,
    changes: "off",
  },
  {
    id: "demo-claude-code",
    name: "Claude Code",
    runsIn: "local",
    connectedAt: now - 60 * DAY_MS,
    lastUsedAt: now - DAY_MS - MINUTE_MS,
    changes: "off",
  },
];

/** Removing an app or changing its rights in the demo leaves the list unchanged. */
export const demoConnectedAppsHandlers = [
  http.get("/v1/apps", () => HttpResponse.json({ apps: demoConnectedApps() })),
  http.delete("/v1/apps/:id", () => HttpResponse.json({})),
  http.patch("/v1/apps/:id", ({ params }) =>
    HttpResponse.json(demoConnectedApps().find(({ id }) => id === params.id)),
  ),
];
