import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * A user service, as systemd (Linux) or launchd (macOS) runs it: the file to write, and the
 * commands that load, start, stop, unload and read it. The background monitor and the Web app
 * share it; each gives its own names and command.
 */
export type ServiceCommand = { file: string; args: string[] };

export type ServiceSpec = {
  /** The systemd unit's name, without `.service`, such as `nido-daemon`. */
  unit: string;
  /** The LaunchAgent's label, such as `com.nido.daemon`. */
  label: string;
  /** systemd's `Description=`. */
  description: string;
  /** The program and its arguments. */
  command: readonly string[];
  /** The folder it starts in. The service manager's own when unset. */
  workingDirectory?: string;
};

export type ServicePlan = {
  platform: NodeJS.Platform;
  targetPath: string;
  content: string;
  /** Loads the written file and starts the service, also at every login or boot. */
  activateCommands: ServiceCommand[];
  /** Starts the loaded service as it is. */
  startCommands: ServiceCommand[];
  /** Stops it until the next login or boot, or until it's started again. */
  stopCommands: ServiceCommand[];
  /** Stops it and unloads it, so it no longer starts at login or boot. */
  deactivateCommands: ServiceCommand[];
  /** Prints what `parseServiceStatus` reads. Fails when the service isn't loaded. */
  statusCommand: ServiceCommand;
};

function xml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function systemdQuote(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** Words such as `run` and `--home` are written as they are; paths and values are quoted. */
function execStartArgument(value: string): string {
  return /^-{0,2}[a-z][a-z-]*$/.test(value) ? value : systemdQuote(value);
}

/**
 * The service for `spec` on `platform`, with its file at `targetPath`. Null on a platform that
 * has neither systemd nor launchd: each caller says what isn't supported there.
 */
export function planUserService(
  spec: ServiceSpec,
  platform: NodeJS.Platform,
  targetPath: string,
): ServicePlan | null {
  if (platform === "linux") {
    const unit = `${spec.unit}.service`;
    return {
      platform,
      targetPath,
      content: [
        "[Unit]",
        `Description=${spec.description}`,
        "After=default.target",
        "",
        "[Service]",
        "Type=simple",
        ...(spec.workingDirectory === undefined
          ? []
          : [`WorkingDirectory=${spec.workingDirectory}`]),
        `ExecStart=${spec.command.map(execStartArgument).join(" ")}`,
        "Restart=on-failure",
        "RestartSec=2",
        "",
        "[Install]",
        "WantedBy=default.target",
        "",
      ].join("\n"),
      activateCommands: [
        { file: "systemctl", args: ["--user", "daemon-reload"] },
        { file: "systemctl", args: ["--user", "enable", "--now", unit] },
      ],
      startCommands: [{ file: "systemctl", args: ["--user", "start", unit] }],
      stopCommands: [{ file: "systemctl", args: ["--user", "stop", unit] }],
      deactivateCommands: [
        { file: "systemctl", args: ["--user", "disable", "--now", unit] },
        { file: "systemctl", args: ["--user", "daemon-reload"] },
      ],
      statusCommand: {
        file: "systemctl",
        args: ["--user", "show", unit, "--property=ActiveState", "--property=MainPID"],
      },
    };
  }

  if (platform === "darwin") {
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const workingDirectory =
      spec.workingDirectory === undefined
        ? ""
        : `\n  <key>WorkingDirectory</key><string>${xml(spec.workingDirectory)}</string>`;
    const bootout = { file: "launchctl", args: ["bootout", `gui/${uid}`, targetPath] };
    return {
      platform,
      targetPath,
      content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(spec.label)}</string>
  <key>ProgramArguments</key>
  <array>
${spec.command.map((value) => `    <string>${xml(value)}</string>`).join("\n")}
  </array>${workingDirectory}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
</dict>
</plist>
`,
      activateCommands: [{ file: "launchctl", args: ["bootstrap", `gui/${uid}`, targetPath] }],
      startCommands: [{ file: "launchctl", args: ["kickstart", `gui/${uid}/${spec.label}`] }],
      // The LaunchAgent loads again at the next login, as a stopped systemd unit starts at boot.
      stopCommands: [bootout],
      deactivateCommands: [bootout],
      statusCommand: { file: "launchctl", args: ["print", `gui/${uid}/${spec.label}`] },
    };
  }

  return null;
}

export type ServiceStatus = { running: boolean; pid: number | null };

/** What `statusCommand` printed: whether the service runs, and its process. */
export function parseServiceStatus(platform: NodeJS.Platform, output: string): ServiceStatus {
  const value = (pattern: RegExp) => pattern.exec(output)?.[1] ?? null;
  const pidText =
    platform === "darwin" ? value(/^\s*pid = (\d+)\s*$/m) : value(/^MainPID=(\d+)\s*$/m);
  const pid = pidText === null || pidText === "0" ? null : Number(pidText);
  const running =
    platform === "darwin"
      ? value(/^\s*state = (\S+)\s*$/m) === "running"
      : value(/^ActiveState=(\S+)\s*$/m) === "active";
  return { running: running && pid !== null, pid: running ? pid : null };
}

/** Runs `commands` in order, and stops at the first that fails. */
export async function runServiceCommands(commands: readonly ServiceCommand[]): Promise<void> {
  for (const command of commands) await execFileAsync(command.file, command.args);
}

/** Asks the service manager whether the service runs. One that isn't loaded doesn't. */
export async function readServiceStatus(plan: ServicePlan): Promise<ServiceStatus> {
  const { file, args } = plan.statusCommand;
  return execFileAsync(file, args).then(
    ({ stdout }) => parseServiceStatus(plan.platform, stdout),
    () => ({ running: false, pid: null }),
  );
}
