import { devNull } from "node:os";
import { isGitVersionAtLeast } from "./git-program.js";

/**
 * Options for every Git command Nido runs. Another account may be able to write the repository, and
 * a hook or fsmonitor program planted there would run as whoever runs Nido.
 */
export const SAFE_GIT_CONFIG_ARGS: readonly string[] = [
  "-c",
  `core.hooksPath=${devNull}`,
  "-c",
  "core.fsmonitor=false",
];

/** `file` lets Git copy between two folders on this device. */
export type GitProtocol = "file";

/**
 * All Git commands skip optional locks and block fetches unless the caller allows a protocol.
 * Older Git ignores `GIT_NO_LAZY_FETCH`. Every version honors `GIT_ALLOW_PROTOCOL`, which takes
 * precedence over the repository's `protocol.*` settings.
 */
export function safeGitVariables(allowProtocol?: GitProtocol): Record<string, string> {
  return {
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: allowProtocol ?? "",
  };
}

// Inherit only these variables from Nido's environment. This excludes every `GIT_*` variable.
const POSIX_KEEP = ["PATH", "TMPDIR"];
const WINDOWS_KEEP = [
  "PATH",
  "SYSTEMROOT",
  "WINDIR",
  "SYSTEMDRIVE",
  "TEMP",
  "TMP",
  "PATHEXT",
  "COMSPEC",
];

/**
 * To skip user and system settings, point Git's home folder, global and system config,
 * and external attribute and ignore files at `/dev/null` on every platform.
 * Git for Windows accepts this path but rejects Node's `devNull` (`\\.\nul`) as a config file.
 *
 * Git still reads the history's own `config` and attributes. A `filter` or `diff.external`
 * can run a program. The caller must make sure no other account can write the history.
 */
export const GIT_NULL_PATH = "/dev/null";

/**
 * History commands accept extra variables for the index file, author and other settings.
 * Apply the isolation settings last so `extra` can't override them.
 */
export function isolatedGitEnv(
  base: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  extra: Record<string, string> = {},
  allowProtocol?: GitProtocol,
): Record<string, string> {
  const keep = platform === "win32" ? WINDOWS_KEEP : POSIX_KEEP;
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (keep.includes(platform === "win32" ? name.toUpperCase() : name)) env[name] = value;
  }
  return {
    ...env,
    ...extra,
    // Use a fixed locale so we can recognize Git's messages.
    LC_ALL: "C",
    HOME: GIT_NULL_PATH,
    XDG_CONFIG_HOME: GIT_NULL_PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: GIT_NULL_PATH,
    GIT_CONFIG_SYSTEM: GIT_NULL_PATH,
    GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    ...safeGitVariables(allowProtocol),
  };
}

/**
 * For each history command, these `-c` settings take precedence over the repository's `config`.
 * Git skips its ownership check for the history in `gitDir`.
 */
export function isolatedGitConfigArgs(gitDir?: string): string[] {
  const settings = [
    `core.attributesFile=${GIT_NULL_PATH}`,
    `core.excludesFile=${GIT_NULL_PATH}`,
    "core.autocrlf=false",
    "core.safecrlf=false",
    "core.quotePath=false",
    "core.ignoreCase=false",
    "core.precomposeUnicode=false",
    "core.untrackedCache=false",
    "core.longpaths=true",
    "core.symlinks=true",
    "core.fileMode=true",
    // On every platform, reject names that HFS+ or NTFS would treat as `.git` when saving.
    "core.protectHFS=true",
    "core.protectNTFS=true",
    "commit.gpgSign=false",
    "gc.auto=0",
  ];
  if (gitDir) settings.push(`safe.directory=${gitDir.replaceAll("\\", "/")}`);
  return [...SAFE_GIT_CONFIG_ARGS, ...settings.flatMap((setting) => ["-c", setting])];
}

/**
 * Settings for a command whose objects or branch must survive a power cut. By default, Git moves a
 * branch without waiting until its objects are on the disk. `batch` syncs many objects at once.
 */
export function syncedGitConfigArgs(version: string): string[] {
  if (!isGitVersionAtLeast(version, "2.36.0")) return ["-c", "core.fsyncObjectFiles=true"];
  return ["-c", "core.fsync=loose-object,reference", "-c", "core.fsyncMethod=batch"];
}
