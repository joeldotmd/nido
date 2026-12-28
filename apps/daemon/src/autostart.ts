import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { daemonServicePath } from "@nido/core";
import { ignoreFolderFlags } from "./bun-flags.js";
import { planUserService, runServiceCommands, type ServicePlan } from "./user-service.js";

const execFileAsync = promisify(execFile);

/** The background monitor's service. Windows has its own launcher, and no stop or status. */
export type AutostartPlan = Omit<ServicePlan, "stopCommands" | "statusCommand">;

export type AutostartOptions = {
  homePath: string;
  /**
   * The monitor's state folder, written into the service's command line. A service often starts
   * without the shell's `XDG_STATE_HOME`, and this keeps the service and the CLI on one folder.
   */
  stateFolder?: string;
  entryPath: string;
  bunPath?: string;
  platform?: NodeJS.Platform;
  targetPath?: string;
  activate?: boolean;
};

export function planDaemonAutostart(options: AutostartOptions): AutostartPlan {
  const platform = options.platform ?? process.platform;
  const bunPath = options.bunPath ?? process.execPath;
  const bunFlags = ignoreFolderFlags(platform);
  // Core decides where the service file goes, so it finds the one installed here.
  const targetPath = options.targetPath ?? daemonServicePath(platform);
  // Goes after `--home`, so `readWindowsLauncherHome` still reads the Home.
  const stateDir = options.stateFolder === undefined ? "" : ` --state-dir "${options.stateFolder}"`;

  if (platform === "win32" && targetPath) {
    return {
      platform,
      targetPath,
      content: [
        "@echo off",
        ":restart",
        `"${bunPath}" ${bunFlags.join(" ")} "${options.entryPath}" run --home "${options.homePath}"${stateDir}`,
        "if %ERRORLEVEL% EQU 0 exit /b 0",
        // Without the full path, cmd looks for timeout in the current folder first.
        '"%SystemRoot%\\System32\\timeout.exe" /t 2 /nobreak >nul',
        "goto restart",
        "",
      ].join("\r\n"),
      activateCommands: [],
      startCommands: [],
      deactivateCommands: [],
    };
  }

  const service =
    targetPath &&
    planUserService(
      {
        unit: "nido-daemon",
        label: "com.nido.daemon",
        description: "Nido background monitor",
        command: [
          bunPath,
          ...bunFlags,
          options.entryPath,
          "run",
          "--home",
          options.homePath,
          ...(options.stateFolder === undefined ? [] : ["--state-dir", options.stateFolder]),
        ],
      },
      platform,
      targetPath,
    );
  if (service) {
    const { stopCommands: _stop, statusCommand: _status, ...plan } = service;
    return plan;
  }

  throw new Error(`The background monitor isn't supported on ${platform}.`);
}

/**
 * The Home an installed Windows launcher runs, read from the line `planDaemonAutostart` writes, or
 * null when the launcher can't be read. Windows paths can't hold `"`, so the quotes end the path.
 */
export async function readWindowsLauncherHome(targetPath: string): Promise<string | null> {
  const content = await readFile(targetPath, "utf8").catch(() => "");
  return /\brun --home "([^"]+)"/.exec(content)?.[1] ?? null;
}

async function removeAutostartFile(path: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(path, { force: true });
      return;
    } catch (error) {
      const code =
        typeof error === "object" && error && "code" in error ? Reflect.get(error, "code") : null;
      if ((code !== "EBUSY" && code !== "EPERM") || attempt >= 24) throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    }
  }
}

/** Loads the written service and starts it. Windows has no commands: its launcher is run directly. */
export async function activateDaemonAutostart(plan: AutostartPlan): Promise<void> {
  await runServiceCommands(plan.activateCommands);
}

export async function installDaemonAutostart(options: AutostartOptions): Promise<AutostartPlan> {
  const plan = planDaemonAutostart(options);
  await mkdir(dirname(plan.targetPath), { recursive: true });
  await writeFile(plan.targetPath, plan.content, "utf8");
  if (options.activate !== false) await activateDaemonAutostart(plan);
  return plan;
}

export async function startDaemonAutostart(plan: AutostartPlan): Promise<void> {
  await runServiceCommands(plan.startCommands);
}

/** Stops and unloads the installed service, whichever Home it runs for. A command that fails is skipped. */
export async function deactivateDaemonAutostart(plan: AutostartPlan): Promise<void> {
  for (const command of plan.deactivateCommands) {
    await execFileAsync(command.file, command.args).catch(() => undefined);
  }
}

export async function uninstallDaemonAutostart(options: AutostartOptions): Promise<AutostartPlan> {
  const plan = planDaemonAutostart(options);
  if (options.activate !== false) await deactivateDaemonAutostart(plan);
  await removeAutostartFile(plan.targetPath);
  return plan;
}
