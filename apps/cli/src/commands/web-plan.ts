import type { NidoCopy } from "@nido/core";
import { DEV_STARTER_ENV } from "@nido/daemon";

/** The installed copy's port, in the foreground and as a service. */
export const INSTALLED_WEB_PORT = 6436;
/** A dev build's ports, when `NIDO_WEB_DEV_PORTS` doesn't give others. */
export const DEV_WEB_PORTS: PortRange = { first: 6440, last: 6449 };
/** Another range for a dev build's page, such as `6450-6459`, which agents' accounts get. */
export const DEV_PORTS_ENV = "NIDO_WEB_DEV_PORTS";

export type PortRange = { first: number; last: number };

/** The ports `nido web` tries, in order, and the range they come from, if any. */
export type WebPorts = { ports: number[]; range: PortRange | null };

export type WebProcessName = "api" | "web" | "monitor";

/** A process `nido web` starts with Bun, from the copy's top folder. */
export type WebProcess = {
  name: WebProcessName;
  /** Bun's arguments. */
  args: string[];
  /** Set on top of `nido web`'s own environment. */
  env: Record<string, string>;
};

export type WebRunPlan = {
  mode: "dev" | "installed";
  /** The page's port. */
  webPort: number;
  /** The API's port: the page's own for an installed copy. */
  apiPort: number;
  processes: WebProcess[];
  /** What `nido web` prints once everything answers. */
  lines: string[];
  /** What it prints once everything has stopped; a dev build's depends on the monitor. */
  stoppedLine: string | null;
};

export type WebRunInput = {
  copy: NidoCopy;
  homePath: string;
  /** The copy's version, as `nido --version` prints it. */
  version: string;
  /** `--port`, as typed. */
  port?: string;
  env: Readonly<Record<string, string | undefined>>;
  /** Which of `webPortChoices`'s ports nothing listens on. */
  freePorts: ReadonlySet<number>;
  /** A free port the system gave, for a dev build's API. */
  apiPort: number;
  /** Vite's command-line script in the copy, for a dev build. */
  viteScript: string;
  /** From the checkout's `.env`, or an installed copy's `web.env`. */
  trustedHosts: readonly string[];
  /** `nido web`'s own process, which the dev monitor names as its starter. */
  pid: number;
};

export type WebProblem = { problem: string };

/** How long the API and the Web app have to answer at start. */
export const START_TIMEOUT_SECONDS = 60;

// Deliberate wording.
export const START_TIMEOUT_LINE = `The Web app didn't start within ${START_TIMEOUT_SECONDS} seconds, so this dev build has stopped.`;

/** What an installed copy prints once it has stopped. */
export const INSTALLED_STOPPED_LINE = "Web app stopped.";

/** `value` as a port, or null when it isn't a whole number from 1 to 65535. */
function parsePort(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65_535 ? port : null;
}

export function portProblem(value: string): string {
  return `Unable to use port \`${value}\`: a port is a whole number from 1 to 65535.`;
}

export function rangeProblem(value: string): string {
  return `Unable to read \`${DEV_PORTS_ENV}\` (\`${value}\`): it should be a range of ports, such as \`6450-6459\`.`;
}

export function portTakenProblem(port: number): string {
  return `Unable to start the Web app on port ${port}: another program is using it.`;
}

export function rangeFullProblem(range: PortRange): string {
  return `Unable to start the Web app: ports ${range.first}–${range.last} are all in use. Choose another one with \`--port <n>\`.`;
}

/** `NIDO_WEB_DEV_PORTS`, such as `6450-6459`, or the default range when it isn't set. */
function devRange(env: Readonly<Record<string, string | undefined>>): PortRange | WebProblem {
  const value = env[DEV_PORTS_ENV];
  if (value === undefined || value.trim() === "") return DEV_WEB_PORTS;
  const match = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(value);
  const first = match ? parsePort(match[1]!) : null;
  const last = match ? parsePort(match[2]!) : null;
  if (first === null || last === null || first > last) return { problem: rangeProblem(value) };
  return { first, last };
}

/**
 * The ports `nido web` may use for its page, in the order it tries them: `--port`, else 6436 for
 * an installed copy, else the dev build's range.
 */
export function webPortChoices(
  installed: boolean,
  port: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): WebPorts | WebProblem {
  if (port !== undefined) {
    const chosen = parsePort(port);
    return chosen === null ? { problem: portProblem(port) } : { ports: [chosen], range: null };
  }
  if (installed) return { ports: [INSTALLED_WEB_PORT], range: null };
  const range = devRange(env);
  if ("problem" in range) return range;
  const ports = Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first + i);
  return { ports, range };
}

/**
 * What `nido web` runs, without starting anything. A checkout runs a dev build: the API and the
 * monitor with `bun --watch`, and Vite in front of the API. An installed copy runs one process:
 * the API serving the built Web app. A taken `--port` or installed port is a problem, never a
 * silent move. A dev build takes the first free port of its range, and a full range is a problem.
 */
export function planWebRun(input: WebRunInput): WebRunPlan | WebProblem {
  const choices = webPortChoices(input.copy.installed, input.port, input.env);
  if ("problem" in choices) return choices;
  const webPort = choices.ports.find((port) => input.freePorts.has(port));
  if (webPort === undefined) {
    return {
      problem: choices.range
        ? rangeFullProblem(choices.range)
        : portTakenProblem(choices.ports[0]!),
    };
  }

  const trusted = { NIDO_TRUSTED_HOSTS: input.trustedHosts.join(",") };
  const lines = [`Web app: http://127.0.0.1:${webPort}`];
  if (input.trustedHosts.length > 0) lines.push(`Also trusts: ${input.trustedHosts.join(", ")}`);

  if (input.copy.installed) {
    return {
      mode: "installed",
      webPort,
      apiPort: webPort,
      processes: [
        {
          name: "api",
          args: ["apps/api/src/index.ts", "--web-app", "apps/web/dist", "--port", String(webPort)],
          env: trusted,
        },
      ],
      lines: [
        `Nido ${input.version}, installed in \`${input.copy.folder}\`. Using Home at \`${input.homePath}\`.`,
        ...lines,
      ],
      stoppedLine: INSTALLED_STOPPED_LINE,
    };
  }

  const apiPort = input.apiPort;
  return {
    mode: "dev",
    webPort,
    apiPort,
    processes: [
      {
        name: "api",
        args: ["--watch", "apps/api/src/index.ts", "--port", String(apiPort)],
        env: trusted,
      },
      {
        name: "web",
        args: [
          input.viteScript,
          "apps/web",
          "--host",
          "127.0.0.1",
          "--port",
          String(webPort),
          "--strictPort",
        ],
        env: { ...trusted, NIDO_API_PORT: String(apiPort) },
      },
      {
        name: "monitor",
        args: ["--watch", "apps/daemon/src/dev.ts"],
        env: { [DEV_STARTER_ENV]: String(input.pid) },
      },
    ],
    // Deliberate wording.
    lines: [
      `Dev build from \`${input.copy.folder}\`. Using Home at \`${input.homePath}\`.`,
      ...lines,
    ],
    stoppedLine: null,
  };
}
