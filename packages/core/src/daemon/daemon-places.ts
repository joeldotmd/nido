import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { userFolder } from "../setup/user-folders.js";

type Env = Readonly<Record<string, string | undefined>>;

export function supportsDaemonService(platform: NodeJS.Platform): boolean {
  return platform === "win32" || platform === "linux" || platform === "darwin";
}

/**
 * Returns the path of the monitor's service file: a Startup launcher on Windows, a systemd user
 * unit on Linux, a LaunchAgent on macOS. Null where there's no service.
 */
export function daemonServicePath(
  platform: NodeJS.Platform,
  options: { env?: Env; home?: string } = {},
): string | null {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  if (platform === "win32") {
    return join(
      env.APPDATA ?? join(home, "AppData", "Roaming"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Startup",
      "nido-daemon.cmd",
    );
  }
  return userServicePath(platform, home, { unit: "nido-daemon", label: "com.nido.daemon" });
}

/** The Web service sits beside the monitor on Linux and macOS. Other platforms return null. */
export function webServicePath(
  platform: NodeJS.Platform,
  options: { home?: string } = {},
): string | null {
  return userServicePath(platform, options.home ?? homedir(), {
    unit: "nido-web",
    label: "com.nido.web",
  });
}

function userServicePath(
  platform: NodeJS.Platform,
  home: string,
  names: { unit: string; label: string },
): string | null {
  if (platform === "linux")
    return join(home, ".config", "systemd", "user", `${names.unit}.service`);
  if (platform === "darwin") return join(home, "Library", "LaunchAgents", `${names.label}.plist`);
  return null;
}

/** Where to look for the service: this computer's by default. Tests pass a temp file. */
export type DaemonServiceLocation = { platform?: NodeJS.Platform; targetPath?: string };

/** Whether this account has the background monitor's service installed, for any Home. */
export function isDaemonServiceInstalled(options: DaemonServiceLocation = {}): boolean {
  const platform = options.platform ?? process.platform;
  // There's no service to install on other platforms, so there's none installed.
  if (!supportsDaemonService(platform)) return false;
  const targetPath = options.targetPath ?? daemonServicePath(platform);
  return targetPath !== null && existsSync(targetPath);
}

/**
 * Hash the real path to hide it and share state across symlinks. Fold case on Windows and macOS.
 * Fall back to the supplied path if resolution fails.
 */
export function daemonStateKey(
  homePath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  let realPath: string;
  try {
    realPath = realpathSync.native(homePath);
  } catch {
    realPath = homePath;
  }
  const keyed = platform === "win32" || platform === "darwin" ? realPath.toLowerCase() : realPath;
  return createHash("sha256").update(keyed).digest("hex").slice(0, 16);
}

/**
 * The monitor's status, lock and stop request belong to one computer, and a Home may be synced to
 * others, so they never go in the Home. Null when there's no usable state folder.
 */
export function daemonStateFolder(
  homePath: string,
  options: StateFolderOptions = {},
): string | null {
  return nidoStateFolder("daemon", homePath, options);
}

/** Where to find this computer's state folder: this process's by default. Tests pass their own. */
export type StateFolderOptions = {
  env?: Env;
  platform?: NodeJS.Platform;
  homedir?: () => string;
};

/**
 * Chats and the monitor both build their per-computer folder here, so a Home gets the same key in
 * each. Null when there's no usable state folder.
 */
export function nidoStateFolder(
  part: "daemon" | "chats",
  homePath: string,
  options: StateFolderOptions = {},
): string | null {
  const platform = options.platform ?? process.platform;
  const stateFolder = userFolder("state", options.env ?? process.env, platform, options.homedir);
  return stateFolder ? join(stateFolder, "nido", part, daemonStateKey(homePath, platform)) : null;
}

/** Why the monitor can't start without a state folder, and what to set, for `platform`. */
export function noDaemonStateFolderMessage(platform: NodeJS.Platform = process.platform): string {
  const names =
    platform === "win32"
      ? "`LOCALAPPDATA` or `USERPROFILE`"
      : platform === "darwin"
        ? "`HOME`"
        : "`XDG_STATE_HOME` or `HOME`";
  return `Unable to start the background monitor: no folder for its state. Set ${names}.`;
}
