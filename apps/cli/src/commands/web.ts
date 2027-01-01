import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import {
  daemonStateFolder,
  nidoCopyAt,
  parseTrustedHosts,
  readDaemonState,
  readPausedRecord,
  readTakenOverNote,
  requireHomePath,
  webEnvPath,
  type NidoCopy,
  type PausedRecord,
} from "@nido/core";
import {
  devBuildStopSentence,
  SERVICE_STOPPED_LINE,
  STOPPED_BY_COMMAND_LINE,
  STOPPED_LINE,
  takenOverLine,
} from "@nido/daemon";
import { danger } from "../ui/style.js";
import {
  ALREADY_RUNNING_LINES,
  isWebServiceRunning,
  systemWebService,
  WEB_ADDRESS,
} from "./web-service.js";
import {
  INSTALLED_WEB_PORT,
  planWebRun,
  START_TIMEOUT_LINE,
  START_TIMEOUT_SECONDS,
  webPortChoices,
  type WebProcessName,
  type WebRunPlan,
} from "./web-plan.js";
import { noBrowserLine, runWebPair, type WebPairOptions } from "./web-pair.js";

/** The top folder of the copy of Nido this code is in: four up from `apps/cli/src/commands`. */
export const COPY_FOLDER = resolve(import.meta.dir, "..", "..", "..", "..");

const START_TIMEOUT_MS = START_TIMEOUT_SECONDS * 1000;

export type WebCliOptions = { port?: string };

// Which process ended, when it stops the dev build.
const ENDED_LINES: Record<WebProcessName, string> = {
  api: "The API stopped, so this dev build has stopped too.",
  web: "The Web app's dev server stopped, so this dev build has stopped too.",
  monitor: "The background monitor stopped, so this dev build has stopped too.",
};

/** The owner's trusted hostnames for this copy: an installed copy's `web.env`, a checkout's `.env`. */
async function readTrustedHosts(copy: NidoCopy, env: NodeJS.ProcessEnv): Promise<string[]> {
  const envFile = copy.installed ? webEnvPath(env) : null;
  // Without a `web.env`, Bun would read the version folder's `.env` instead.
  if (copy.installed && !envFile) return [];
  // Bun reads the file as the copy's processes will. One left in this shell never counts.
  const { NIDO_TRUSTED_HOSTS: _left, ...clean } = env;
  const read = promisify(execFile)(
    process.execPath,
    [
      ...(envFile ? [`--env-file=${envFile}`] : []),
      "-e",
      "process.stdout.write(process.env.NIDO_TRUSTED_HOSTS ?? '')",
    ],
    { cwd: copy.folder, env: clean },
  );
  return parseTrustedHosts(
    await read.then(
      ({ stdout }) => stdout,
      () => "",
    ),
  );
}

/** The hostnames that the owner trusts for this copy of Nido. */
export async function trustedHostsHere(env: NodeJS.ProcessEnv): Promise<string[]> {
  return readTrustedHosts(await nidoCopyAt(COPY_FOLDER), env);
}

export function webPair(options: WebPairOptions): Promise<void> {
  return runWebPair(options, {
    env: process.env,
    copy: () => nidoCopyAt(COPY_FOLDER),
    isTerminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    callerId: process.getuid?.() ?? null,
    trustedHosts: (copy) => readTrustedHosts(copy, process.env),
    askNido,
    columns: process.stdout.columns,
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    setExitCode: (code) => {
      process.exitCode = code;
    },
  });
}

/** Whether nothing listens on `port` at 127.0.0.1. */
export async function isPortFree(port: number): Promise<boolean> {
  const server = createServer();
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  } catch {
    return false;
  }
  await once(server.close(), "close");
  return true;
}

/** A port the system gives, free now. */
async function systemFreePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  await once(server.close(), "close");
  if (typeof address !== "object" || address === null) throw new Error("No free port.");
  return address.port;
}

function viteScriptIn(copyFolder: string): string {
  const require = createRequire(join(copyFolder, "apps", "web", "package.json"));
  return join(dirname(require.resolve("vite/package.json")), "bin", "vite.js");
}

/** This computer's Web app service, on 6436. */
export function webServiceSystem() {
  return systemWebService({
    portTaken: async () => !(await isPortFree(INSTALLED_WEB_PORT)),
    answers: () => answers(`${WEB_ADDRESS}/`),
  });
}

const hasExited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

export async function answers(url: string): Promise<boolean> {
  // A server that takes the connection but never answers mustn't hold up the start's time limit.
  return fetch(url, { signal: AbortSignal.timeout(2000) }).then(
    (response) => response.ok,
    () => false,
  );
}

async function askNido(port: number, challenge: string): Promise<{ proof: string | null } | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/health?challenge=${challenge}`, {
      // A redirect could send the challenge to a different port.
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json().catch(() => null);
    const proof = typeof body === "object" && body !== null && "proof" in body ? body.proof : null;
    return { proof: typeof proof === "string" ? proof : null };
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

/**
 * `nido web`: runs this copy's API and Web app on 127.0.0.1 until Ctrl+C. A checkout runs a dev
 * build with its own background monitor; an installed copy, the API serving the built Web app.
 */
export async function runWeb(options: WebCliOptions, version: string): Promise<void> {
  const fail = (message: string) => {
    console.error(danger(message));
    process.exitCode = 1;
  };
  let plan: WebRunPlan;
  let homePath: string;
  let copy: NidoCopy;
  try {
    copy = await nidoCopyAt(COPY_FOLDER);
    homePath = await requireHomePath({ env: process.env });
    const choices = webPortChoices(copy.installed, options.port, process.env);
    if ("problem" in choices) return fail(choices.problem);
    const free = await Promise.all(choices.ports.map(isPortFree));
    if (
      copy.installed &&
      choices.ports.length === 1 &&
      choices.ports[0] === INSTALLED_WEB_PORT &&
      !free[0] &&
      (await isWebServiceRunning(webServiceSystem()))
    ) {
      for (const line of ALREADY_RUNNING_LINES) console.log(line);
      return;
    }
    const planned = planWebRun({
      copy,
      homePath,
      version,
      ...(options.port !== undefined && { port: options.port }),
      env: process.env,
      freePorts: new Set(choices.ports.filter((_, i) => free[i])),
      apiPort: copy.installed ? 0 : await systemFreePort(),
      viteScript: copy.installed ? "" : viteScriptIn(copy.folder),
      trustedHosts: await readTrustedHosts(copy, process.env),
      pid: process.pid,
    });
    if ("problem" in planned) return fail(planned.problem);
    plan = planned;
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = await runPlan(plan, copy, homePath);
}

/** Runs the planned processes until a signal or until one ends; returns the exit code. */
async function runPlan(plan: WebRunPlan, copy: NidoCopy, homePath: string): Promise<number> {
  const stateFolder = daemonStateFolder(homePath, { env: process.env });
  const { NIDO_TRUSTED_HOSTS: _left, ...baseEnv } = process.env;
  const children = new Map<WebProcessName, ChildProcess>();
  for (const planned of plan.processes) {
    const child = spawn(process.execPath, planned.args, {
      cwd: copy.folder,
      env: { ...baseEnv, ...planned.env },
      // Only their errors show. The monitor's output is its sentences, which `nido web` passes on.
      stdio: ["ignore", planned.name === "monitor" ? "pipe" : "ignore", "inherit"],
      // Their own process group, so Ctrl+C reaches only `nido web`, which stops each one once.
      detached: process.platform !== "win32",
    });
    children.set(planned.name, child);
  }
  const monitor = children.get("monitor");

  let started = false;
  const held: string[] = [];
  const say = (line: string) => (started ? console.log(line) : held.push(line));
  const takenOver = { printed: false, seen: false };
  let stoppedService = false;
  let lastPaused: PausedRecord | null = null;

  let finish: (reason: StopReason) => void = () => undefined;
  const stopped = new Promise<StopReason>((resolvePromise) => {
    finish = resolvePromise;
  });

  if (monitor?.stdout) {
    const [takenBefore, takenAfter] = takenOverLine("\0").split("\0") as [string, string];
    createInterface({ input: monitor.stdout }).on("line", (line) => {
      if (line === STOPPED_BY_COMMAND_LINE) {
        say(line);
        finish({ kind: "command" });
        return;
      }
      if (line === SERVICE_STOPPED_LINE) stoppedService = true;
      if (line.startsWith(takenBefore) && line.endsWith(takenAfter)) {
        takenOver.seen = true;
        takenOver.printed = true;
      }
      say(line);
    });
  }

  for (const [name, child] of children) {
    child.once("exit", async () => {
      if (name === "monitor" && monitor?.pid !== undefined && stateFolder) {
        // A newer dev build ended this one's monitor when it didn't let go: the API and the Web
        // app keep running.
        const note = await readTakenOverNote(stateFolder, monitor.pid).catch(() => null);
        if (note || takenOver.seen) {
          takenOver.seen = true;
          if (!takenOver.printed && note) say(takenOverLine(note.by));
          takenOver.printed = true;
          return;
        }
      }
      finish({ kind: "ended", name });
    });
  }

  const onSignal = () => finish({ kind: "signal" });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, onSignal);

  const watchPaused = setInterval(() => {
    if (!stateFolder) return;
    readPausedRecord(stateFolder).then(
      (paused) => {
        if (paused) lastPaused = paused;
      },
      () => undefined,
    );
  }, 1000);

  const ready = waitUntilReady(plan, children, homePath, stateFolder, takenOver, stopped);
  const first = await Promise.race([ready, stopped]);
  let reason: StopReason;
  if (first === "timeout") {
    console.error(danger(START_TIMEOUT_LINE));
    reason = { kind: "timeout" };
  } else if (first === "ready") {
    started = true;
    for (const line of plan.lines) console.log(line);
    const noBrowser = await noBrowserLine(homePath, process.env);
    if (noBrowser !== null) console.log(noBrowser);
    for (const line of held.splice(0)) console.log(line);
    reason = await stopped;
  } else {
    for (const line of held.splice(0)) console.log(line);
    reason = first;
  }

  // Read now, while this dev build still holds the monitor.
  const paused =
    (stateFolder ? await readPausedRecord(stateFolder).catch(() => null) : null) ?? lastPaused;
  clearInterval(watchPaused);
  if (reason.kind === "ended") console.log(ENDED_LINES[reason.name]);
  await stopAll(children);
  for (const signal of signals) process.off(signal, onSignal);

  if (plan.stoppedLine !== null) console.log(plan.stoppedLine);
  else if (reason.kind !== "command" && stateFolder) {
    console.log(
      takenOver.seen
        ? STOPPED_LINE
        : await devBuildStopSentence(homePath, stateFolder, { paused, stoppedService }),
    );
  }
  return reason.kind === "ended" || reason.kind === "timeout" ? 1 : 0;
}

type StopReason =
  | { kind: "signal" }
  | { kind: "command" }
  | { kind: "timeout" }
  | { kind: "ended"; name: WebProcessName };

/**
 * Resolves `ready` once the API and the Web app answer and the monitor runs, or was taken over
 * already; `timeout` after `START_TIMEOUT_MS`.
 */
async function waitUntilReady(
  plan: WebRunPlan,
  children: ReadonlyMap<WebProcessName, ChildProcess>,
  homePath: string,
  stateFolder: string | null,
  takenOver: { seen: boolean },
  stopped: Promise<unknown>,
): Promise<"ready" | "timeout"> {
  let done = false;
  void stopped.then(() => {
    done = true;
  });
  const monitorPid = children.get("monitor")?.pid;
  const pending = new Set([
    `http://127.0.0.1:${plan.webPort}/`,
    `http://127.0.0.1:${plan.apiPort}/v1/health`,
  ]);
  const started = Date.now();
  while (!done) {
    for (const url of [...pending]) if (await answers(url)) pending.delete(url);
    const monitorRuns =
      monitorPid === undefined ||
      takenOver.seen ||
      (await readDaemonState(homePath, { stateFolder, olderMonitor: false }).then(
        ({ state, health }) => state === "running" && health?.pid === monitorPid,
        () => false,
      ));
    if (pending.size === 0 && monitorRuns) return "ready";
    if (Date.now() - started >= START_TIMEOUT_MS) return "timeout";
    await sleep(100);
  }
  // `stopped` decides the race.
  return "timeout";
}

/** Asks each process to stop, and ends any still running after 5 seconds. */
async function stopAll(children: ReadonlyMap<WebProcessName, ChildProcess>): Promise<void> {
  const running = [...children.values()].filter((child) => !hasExited(child));
  const exited = running.map((child) => once(child, "exit"));
  for (const child of running) child.kill("SIGTERM");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = await Promise.race([
    Promise.all(exited).then(() => false),
    new Promise<boolean>((resolvePromise) => {
      timer = setTimeout(() => resolvePromise(true), 5000);
    }),
  ]);
  clearTimeout(timer);
  if (!timedOut) return;
  for (const child of running) if (!hasExited(child)) child.kill("SIGKILL");
  await Promise.all(exited);
}
