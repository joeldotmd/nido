import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { webEnvPath, webServicePath, type NidoCopy } from "@nido/core";
import {
  planUserService,
  readServiceStatus,
  runServiceCommands,
  type ServicePlan,
  type ServiceStatus,
} from "@nido/daemon";
import { INSTALLED_WEB_PORT, portTakenProblem } from "./web-plan.js";

const execFileAsync = promisify(execFile);

export type WebServiceAction = "install" | "status" | "stop" | "restart" | "uninstall";

export const WEB_SERVICE_ACTIONS: readonly WebServiceAction[] = [
  "install",
  "status",
  "stop",
  "restart",
  "uninstall",
];

export const WEB_ADDRESS = `http://127.0.0.1:${INSTALLED_WEB_PORT}`;
const ADDRESS_LINE = `Web app: ${WEB_ADDRESS}`;

const START_TIMEOUT_MS = 10_000;
const STOP_TIMEOUT_MS = 5000;

/** The service manager and the Web app's port. Tests pass fakes, so they never touch the real one. */
export type WebServiceSystem = {
  platform: NodeJS.Platform;
  /** The service file; `webServicePath`'s by default. */
  targetPath: string | null;
  run(commands: ServicePlan["activateCommands"]): Promise<void>;
  status(plan: ServicePlan): Promise<ServiceStatus>;
  /** Whether something listens on the Web app's port. */
  portTaken(): Promise<boolean>;
  /** Whether the Web app answers on its port. */
  answers(): Promise<boolean>;
  /** The copy of Nido a running process was started from. */
  processFolder(pid: number): Promise<string | null>;
  startTimeoutMs?: number;
  stopTimeoutMs?: number;
};

const PLATFORM_NAMES: Partial<Record<NodeJS.Platform, string>> = { win32: "Windows" };

/** Callers put "Unable to <action> the Web app service:" in front, unless it starts with "Unable to". */
export function notSupportedMessage(platform: NodeJS.Platform): string {
  return `it isn't supported on ${PLATFORM_NAMES[platform] ?? platform} yet.`;
}

export const NOT_INSTALLED_MESSAGE = "it isn't installed. Run `nido web install` first.";

export function devBuildMessage(folder: string): string {
  return `\`${folder}\` is a dev build, and the service only runs the installed copy. Run \`nido web\` instead.`;
}

/** The same words the API uses when it has no build to serve. */
export function noBuildMessage(folder: string): string {
  return `Unable to serve the Web app: no build in \`${folder}\`. Run \`bun run build:web\` first.`;
}

export function timeoutMessage(action: "start" | "stop", timeoutMs: number): string {
  return `Unable to ${action} the Web app service within ${timeoutMs / 1000} seconds. Run \`nido web status\` to check.`;
}

const FAILED_ACTION: Record<WebServiceAction, string> = {
  install: "install",
  status: "check",
  stop: "stop",
  restart: "restart",
  uninstall: "uninstall",
};

/** The error line for a failed `nido web <action>`, with the action in front. */
export function webServiceErrorLine(action: WebServiceAction, message: string): string {
  if (message.startsWith("Unable to")) return message;
  return `Unable to ${FAILED_ACTION[action]} the Web app service: ${message}`;
}

/**
 * The Web app's service for an installed copy: Bun runs the copy's API with its built Web app on
 * 6436, from the copy's real folder, with the owner's `web.env`. The Home isn't in it: the API
 * reads the saved Home when it starts.
 */
export function planWebService(options: {
  copy: NidoCopy;
  bunPath: string;
  envFile: string;
  platform: NodeJS.Platform;
  targetPath: string | null;
}): ServicePlan | null {
  const { copy, platform, targetPath } = options;
  if (!targetPath) return null;
  return planUserService(
    {
      unit: "nido-web",
      label: "com.nido.web",
      description: "Nido Web app",
      command: [
        options.bunPath,
        // Also keeps Bun from reading a `.env` in the folder it starts in.
        `--env-file=${options.envFile}`,
        join(copy.folder, "apps", "api", "src", "index.ts"),
        "--web-app",
        join(copy.folder, "apps", "web", "dist"),
        "--port",
        String(INSTALLED_WEB_PORT),
      ],
      workingDirectory: copy.folder,
    },
    platform,
    targetPath,
  );
}

/** The service's plan for reading, stopping and removing it, whatever copy it runs. */
function installedPlan(system: WebServiceSystem): ServicePlan {
  const plan = planWebService({
    copy: { folder: "/", installed: true },
    bunPath: "bun",
    envFile: "",
    platform: system.platform,
    targetPath: system.targetPath,
  });
  if (!plan) throw new Error(notSupportedMessage(system.platform));
  return plan;
}

export function isWebServiceInstalled(system: WebServiceSystem): boolean {
  return system.targetPath !== null && existsSync(system.targetPath);
}

async function waitUntil(
  reached: () => Promise<boolean>,
  action: "start" | "stop",
  timeoutMs: number,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await reached()) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  if (await reached()) return;
  throw new Error(timeoutMessage(action, timeoutMs));
}

const isUp = async (plan: ServicePlan, system: WebServiceSystem) =>
  (await system.status(plan)).running && (await system.answers());

const isDown = async (plan: ServicePlan, system: WebServiceSystem) =>
  !(await system.status(plan)).running && !(await system.portTaken());

/** Refuses when another program holds 6436, where the service would fail again and again. */
async function requireFreePort(system: WebServiceSystem): Promise<void> {
  if (await system.portTaken()) throw new Error(portTakenProblem(INSTALLED_WEB_PORT));
}

/** Starts the written service and waits until the Web app answers. */
async function startService(plan: ServicePlan, system: WebServiceSystem): Promise<void> {
  await system.run(plan.activateCommands);
  await waitUntil(() => isUp(plan, system), "start", system.startTimeoutMs ?? START_TIMEOUT_MS);
}

/** Stops the service and waits until 6436 is free. Says whether it was running. */
async function stopService(plan: ServicePlan, system: WebServiceSystem): Promise<boolean> {
  const wasRunning = (await system.status(plan)).running;
  // launchd refuses to unload a service that isn't loaded; that one is stopped already.
  await system.run(plan.stopCommands).catch((error: unknown) => {
    if (wasRunning) throw error;
  });
  // One that wasn't running doesn't hold 6436, whatever else may.
  if (!wasRunning) return false;
  await waitUntil(() => isDown(plan, system), "stop", system.stopTimeoutMs ?? STOP_TIMEOUT_MS);
  return true;
}

/**
 * `nido web install`: writes the service for this installed copy, starts it, and returns once the
 * Web app answers. One already installed is stopped first, so it runs this copy afterwards.
 */
export async function installWebService(
  copy: NidoCopy,
  env: Readonly<Record<string, string | undefined>>,
  system: WebServiceSystem,
  bunPath = process.execPath,
): Promise<ServicePlan> {
  if (!copy.installed) throw new Error(devBuildMessage(copy.folder));
  const envFile = webEnvPath(env, system.platform);
  if (!envFile) throw new Error("there's no config folder for `web.env`.");
  const plan = planWebService({
    copy,
    bunPath,
    envFile,
    platform: system.platform,
    targetPath: system.targetPath,
  });
  if (!plan) throw new Error(notSupportedMessage(system.platform));
  const build = join(copy.folder, "apps", "web", "dist");
  if (!existsSync(join(build, "index.html"))) throw new Error(noBuildMessage(build));
  if (isWebServiceInstalled(system)) await stopService(plan, system);
  await requireFreePort(system);
  await mkdir(dirname(plan.targetPath), { recursive: true });
  await writeFile(plan.targetPath, plan.content, "utf8");
  await startService(plan, system);
  return plan;
}

/** `nido web restart`: stops the installed service and starts it as it is. */
export async function restartWebService(system: WebServiceSystem): Promise<void> {
  const plan = installedPlan(system);
  if (!isWebServiceInstalled(system)) throw new Error(NOT_INSTALLED_MESSAGE);
  await stopService(plan, system);
  await requireFreePort(system);
  await startService(plan, system);
}

/** `nido web stop`: stops the service until it's started again. Says whether it was running. */
export async function stopWebService(system: WebServiceSystem): Promise<boolean> {
  const plan = installedPlan(system);
  if (!isWebServiceInstalled(system)) return false;
  return stopService(plan, system);
}

/** `nido web uninstall`: stops the service, unloads it, and removes its file. */
export async function uninstallWebService(system: WebServiceSystem): Promise<ServicePlan> {
  const plan = installedPlan(system);
  if (isWebServiceInstalled(system)) {
    await stopService(plan, system);
    await system.run(plan.deactivateCommands).catch(() => undefined);
  }
  await rm(plan.targetPath, { force: true });
  return plan;
}

export type WebServiceStatus =
  | { installed: false }
  | { installed: true; running: false }
  | { installed: true; running: true; pid: number; folder: string | null };

/** Whether the service is installed and runs, and the copy its process was started from. */
export async function readWebServiceStatus(system: WebServiceSystem): Promise<WebServiceStatus> {
  if (!isWebServiceInstalled(system)) return { installed: false };
  const status = await system.status(installedPlan(system));
  if (!status.running || status.pid === null) return { installed: true, running: false };
  return {
    installed: true,
    running: true,
    pid: status.pid,
    folder: await system.processFolder(status.pid),
  };
}

export function webServiceStatusLines(status: WebServiceStatus): string[] {
  if (!status.installed) {
    return ["Web app service isn't installed. Run `nido web install` to install it."];
  }
  if (!status.running) {
    return ["Web app service is installed but not running. Run `nido web restart` to start it."];
  }
  return [
    status.folder === null
      ? "Web app service is running."
      : `Web app service is running from \`${status.folder}\`.`,
    ADDRESS_LINE,
    `PID: ${status.pid}`,
  ];
}

/** Whether the installed service is what runs on 6436, for `nido web` from the installed copy. */
export async function isWebServiceRunning(system: WebServiceSystem): Promise<boolean> {
  if (!isWebServiceInstalled(system)) return false;
  return (await system.status(installedPlan(system))).running;
}

export const ALREADY_RUNNING_LINES = ["The Web app service is already running.", ADDRESS_LINE];

/** The folder that holds `apps/api/src/index.ts` in a command line, with symlinks resolved. */
async function copyFolderIn(args: readonly string[]): Promise<string | null> {
  const entry = args.find((arg) => arg.endsWith("/apps/api/src/index.ts"));
  if (!entry) return null;
  return realpath(entry.slice(0, -"/apps/api/src/index.ts".length)).catch(() => null);
}

async function processFolder(platform: NodeJS.Platform, pid: number): Promise<string | null> {
  if (platform === "linux") {
    const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
    return (
      (await copyFolderIn(cmdline.split("\0"))) ??
      (await readlink(`/proc/${pid}/cwd`).catch(() => null))
    );
  }
  // macOS: `ps` joins the arguments with spaces, so each one is read up to the next ` /`.
  const { stdout } = await execFileAsync("ps", ["-ww", "-o", "command=", "-p", String(pid)]).catch(
    () => ({ stdout: "" }),
  );
  return copyFolderIn(stdout.trim().split(/ (?=\/)/));
}

/** This computer's service manager and port. */
export function systemWebService(helpers: {
  portTaken(): Promise<boolean>;
  answers(): Promise<boolean>;
}): WebServiceSystem {
  const platform = process.platform;
  return {
    platform,
    targetPath: webServicePath(platform),
    run: runServiceCommands,
    status: readServiceStatus,
    portTaken: helpers.portTaken,
    answers: helpers.answers,
    processFolder: (pid) => processFolder(platform, pid),
  };
}
