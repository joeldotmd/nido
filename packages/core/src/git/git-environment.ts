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
 * Variables for every Git command Nido runs: no optional locks, and no fetch unless the caller
 * allows a protocol. Older Git ignores `GIT_NO_LAZY_FETCH`, but every version reads
 * `GIT_ALLOW_PROTOCOL`, which also outranks the `protocol.*` settings in a repository's config.
 */
export function safeGitVariables(allowProtocol?: GitProtocol): Record<string, string> {
  return {
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_ALLOW_PROTOCOL: allowProtocol ?? "",
  };
}

// An allow-list: every `GIT_*` variable, and anything else Nido's own process carries, stays out.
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
 * Where Git's home folder, hooks, global config and outside attribute and ignore files point: the
 * system's null device (`/dev/null`, or `\\.\nul` on Windows). Nothing can be put there, so no
 * account that can write the Home can plant a hook or a config line that Git then runs as
 * whoever runs Nido. Git documents `/dev/null` for `GIT_CONFIG_GLOBAL`.
 */
export const GIT_NULL_PATH = devNull;

/**
 * The environment a history command runs in. `extra` adds the caller's variables, such as the
 * index file and the author; the isolation values come last, so nothing can override them.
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
    // One language, so Git's messages can be recognized.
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
 * The `-c` options every history command gets. They outrank the history's own `config` file.
 * `trusted` lists the repositories the command touches, for Git's ownership check.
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
    // A save never stores a name that stands for `.git` on some file system, on any system.
    "core.protectHFS=true",
    "core.protectNTFS=true",
    "commit.gpgSign=false",
    "gc.auto=0",
    ...trusted.map((path) => `safe.directory=${path.replaceAll("\\", "/")}`),
  ];
  return [...SAFE_GIT_CONFIG_ARGS, ...settings.flatMap((setting) => ["-c", setting])];
}
