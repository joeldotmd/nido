import { devNull } from "node:os";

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
 * Point Git's home folder, global and system config, and external attribute and ignore files at
 * `/dev/null` to skip the user's and the system's settings. Git for Windows accepts `/dev/null`
 * too, but refuses Node's `devNull` there (`\\.\nul`) as a config file.
 *
 * The history's own `config` and attributes still apply, and a `filter` or `diff.external` there
 * runs a program. The caller must make sure no other account can write the history.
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
 * For every history command, `-c` overrides the repository's own `config` file.
 * List the repositories the command uses in `trusted` for Git's ownership check.
 */
export function isolatedGitConfigArgs(trusted: string[]): string[] {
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
    ...trusted.map((path) => `safe.directory=${path.replaceAll("\\", "/")}`),
  ];
  return [...SAFE_GIT_CONFIG_ARGS, ...settings.flatMap((setting) => ["-c", setting])];
}
