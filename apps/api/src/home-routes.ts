import {
  daemonDisplayState,
  readDaemonState,
  type DaemonServiceLocation,
  type DaemonState,
  type HomeAnswer,
  type HomeMonitor,
  type NidoCopy,
} from "@nido/core";
import type { FastifyInstance } from "fastify";
import { thisCopy } from "./copy.js";
import { routeAction } from "./route-actions.js";

export type HomeRoutesOptions = {
  homePath: string;
  /** Where to look for the background monitor's status and service. Tests pass temp places. */
  monitor?: { stateFolder?: string; service?: DaemonServiceLocation };
  /** The copy this API runs from; tests pass another one. */
  apiCopy?: NidoCopy;
};

function monitorAnswer(state: DaemonState): HomeMonitor {
  const running = state.state === "running";
  return {
    state: daemonDisplayState(state.state, state.catchingUpSince),
    copy: state.health?.copy ?? null,
    paused: state.paused ? { copy: state.paused.copy, since: state.paused.since } : null,
    catchingUpSince: state.catchingUpSince,
    lastHeartbeatAt: state.health?.updatedAt ?? null,
    olderMonitorRunning: state.olderMonitor === "running",
    nests: (state.health?.nests ?? []).map((nest) => ({
      id: nest.id ?? null,
      slug: nest.slug,
      state: running ? (nest.pendingSince ? "catching-up" : "up-to-date") : null,
      pendingSince: nest.pendingSince ?? null,
      lastCatalogedAt: nest.lastReconcileAt ?? null,
      lastLagMs: nest.lastLagMs ?? null,
      longestLagMs: nest.longestLagMs ?? null,
    })),
  };
}

/**
 * `GET /v1/home`: a dev build's checkout and Home, and the background monitor's state for the
 * Home, as `nido daemon status` shows it. Both read the monitor's state through Core's
 * `readDaemonState`.
 */
export async function registerHomeRoutes(
  app: FastifyInstance,
  options: HomeRoutesOptions,
): Promise<void> {
  const apiCopy = options.apiCopy ?? (await thisCopy());
  // Only a dev build's page shows these paths, so an installed copy doesn't send them.
  const devBuild = apiCopy.installed
    ? null
    : { checkout: apiCopy.folder, homePath: options.homePath };
  app.get("/v1/home", routeAction("home.read"), async (): Promise<HomeAnswer> => {
    const state = await readDaemonState(options.homePath, options.monitor);
    return { devBuild, monitor: monitorAnswer(state) };
  });
}
