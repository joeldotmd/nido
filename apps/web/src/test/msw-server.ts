import type { HomeAnswer } from "@nido/core/daemon-contract";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { demoHandlers } from "@/demo/demo-handlers";

/** `GET /v1/home` from an installed copy, so the page shows no dev build's strip. */
export const installedHomeAnswer: HomeAnswer = {
  devBuild: null,
  monitor: {
    state: "up-to-date",
    copy: { folder: "/opt/nido/0123abc", installed: true },
    catchingUpSince: null,
    lastHeartbeatAt: null,
    paused: null,
    olderMonitorRunning: false,
    nests: [],
  },
};

/**
 * The unit tests' stand-in for the API: Nest content comes from the demo answers, the Home is an
 * installed copy's, and a Nest has no unfinished moves. Settings requests go on to the network, and
 * any other request fails the test that sent it. A test's `server.use` answers reset after each
 * test.
 */
export const server = setupServer(
  ...demoHandlers,
  http.get("/v1/home", () => HttpResponse.json(installedHomeAnswer)),
  // A Nest has no unfinished moves unless a test says so.
  http.get("/v1/nests/:nestId/transfers", () =>
    HttpResponse.json({ transfers: [], unreadable: [] }),
  ),
);
