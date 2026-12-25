// Browser-safe contract: the shape of `GET /v1/home`'s answer. Keep this module types only, and
// import nothing but other type-only files.

import type { DaemonDisplayState } from "./daemon-state-labels.js";

export type HomeMonitorNest = {
  id: string | null;
  slug: string;
  /** Null while the monitor isn't running: nothing vouches for the Nest then. */
  state: "up-to-date" | "catching-up" | null;
  /** The first change its catalog hasn't caught up with yet. */
  pendingSince: string | null;
  lastCatalogedAt: string | null;
  /** How long its last change, and its slowest, waited to be cataloged. */
  lastLagMs: number | null;
  longestLagMs: number | null;
};

/** One folder of Nido's code: a checkout or worktree, or a version `nido-update` installed. */
export type NidoCopy = {
  /** Its top folder, symlinks resolved: `/opt/nido/<version>`, never `/opt/nido/current`. */
  folder: string;
  /** Whether it's an installed version. Any other copy is a checkout, which runs a dev build. */
  installed: boolean;
};

/** Never put a process ID here, or any path but the folder of a copy a monitor runs from. */
export type HomeMonitor = {
  state: DaemonDisplayState;
  /** The copy the monitor runs from. Null without a status, or in one from an older monitor. */
  copy: NidoCopy | null;
  /** The oldest change any Nest's catalog hasn't caught up with yet. */
  catchingUpSince: string | null;
  lastHeartbeatAt: string | null;
  /** The service's monitor while it's paused for a dev build: its copy, and since when. */
  paused: { copy: NidoCopy; since: string } | null;
  /** A monitor from before the state folder still runs for this Home on this computer. */
  olderMonitorRunning: boolean;
  nests: HomeMonitorNest[];
};

export type HomeAnswer = {
  /** Installed copies report null because they have no checkout. */
  devBuild: { checkout: string; homePath: string } | null;
  monitor: HomeMonitor;
};
