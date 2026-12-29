import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { GitProgramError } from "./git-errors.js";

/** The runner needs Git 2.32 or newer to honor `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM`. */
export const MINIMUM_GIT_VERSION = "2.32.0";

export type GitProgram = {
  /** Full path of the `git` program. */
  path: string;
  version: string;
};

/** Tests can simulate the file system and command output used to find Git. */
export type GitProgramProbe = {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  /** Whether `path` is a file, following links. */
  isFile(path: string): Promise<boolean>;
  isFolder(path: string): Promise<boolean>;
  /** Runs a program and returns its exit code and output. `exitCode` is -1 when it didn't start. */
  run(file: string, args: string[]): Promise<{ exitCode: number; stdout: string }>;
};

const APPLE_GIT = "/usr/bin/git";
const MINIMUM_SHOWN = MINIMUM_GIT_VERSION.split(".").slice(0, 2).join(".");

/**
 * Extracts the version from Git's output, e.g. `2.39.5` from `git version 2.39.5 (Apple Git-154)`.
 * Defaults a missing patch number to 0 and returns null for unrecognized output.
 */
export function parseGitVersion(output: string): string | null {
  const match = /^git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(output.trim());
  if (!match) return null;
  return `${match[1]}.${match[2]}.${match[3] ?? "0"}`;
}

export function isSuitableGitVersion(version: string): boolean {
  return isGitVersionAtLeast(version, MINIMUM_GIT_VERSION);
}

export function isGitVersionAtLeast(version: string, minimum: string): boolean {
  const have = version.split(".").map(Number);
  const need = minimum.split(".").map(Number);
  for (let part = 0; part < 3; part += 1) {
    const difference = (have[part] ?? 0) - (need[part] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return true;
}

function pathVariable(probe: GitProgramProbe): string {
  if (probe.platform !== "win32") return probe.env.PATH ?? "";
  // Windows usually spells it `Path` and treats variable names as case-insensitive.
  const name = Object.keys(probe.env).find((key) => key.toUpperCase() === "PATH");
  return (name ? probe.env[name] : undefined) ?? "";
}

async function versionOf(probe: GitProgramProbe, program: string): Promise<string | null> {
  const result = await probe.run(program, ["--version"]);
  return result.exitCode === 0 ? parseGitVersion(result.stdout) : null;
}

/** Without Apple's developer tools, `/usr/bin/git` only opens the window that offers to install them. */
async function hasDeveloperTools(probe: GitProgramProbe): Promise<boolean> {
  const result = await probe.run("/usr/bin/xcode-select", ["-p"]);
  if (result.exitCode !== 0) return false;
  const folder = result.stdout.trim();
  return folder !== "" && (await probe.isFolder(folder));
}

/**
 * Finds the first suitable `git` on `PATH` for version history.
 * If none qualifies, `GitProgramError` explains what to install or update.
 */
export async function findGitProgram(
  probe: GitProgramProbe = nodeGitProgramProbe(),
): Promise<GitProgram> {
  const paths = probe.platform === "win32" ? win32 : posix;
  // `git.exe` only: a `.cmd` or `.bat` would need a shell.
  const name = probe.platform === "win32" ? "git.exe" : "git";
  const seen = new Set<string>();
  let tooOld: string | null = null;
  let placeholder = false;

  for (const folder of pathVariable(probe).split(paths.delimiter)) {
    // Skip empty and relative entries so they can't select a `git` in the current folder.
    if (!paths.isAbsolute(folder)) continue;
    const candidate = paths.join(folder, name);
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (!(await probe.isFile(candidate))) continue;
    if (
      probe.platform === "darwin" &&
      candidate === APPLE_GIT &&
      !(await hasDeveloperTools(probe))
    ) {
      placeholder = true;
      continue;
    }
    const version = await versionOf(probe, candidate);
    if (version === null) continue;
    if (isSuitableGitVersion(version)) {
      return { path: candidate, version };
    }
    tooOld ??= version;
  }

  if (tooOld !== null) {
    throw new GitProgramError(
      "git-too-old",
      `Unable to use version history: the installed Git is version ${tooOld}, and version ${MINIMUM_SHOWN} or newer is needed. Update Git, then try again.`,
    );
  }
  if (placeholder) {
    throw new GitProgramError(
      "git-placeholder",
      `Unable to use version history: Git isn't installed on this Mac. Install Apple's developer tools or Git ${MINIMUM_SHOWN} or newer, then try again.`,
    );
  }
  throw new GitProgramError(
    "git-missing",
    `Unable to use version history: Git wasn't found on this device. Install Git ${MINIMUM_SHOWN} or newer, then try again.`,
  );
}

/** The probe for the real system. */
export function nodeGitProgramProbe(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): GitProgramProbe {
  const kindOf = async (path: string) => {
    try {
      return await stat(path);
    } catch {
      return null;
    }
  };
  return {
    platform,
    env,
    isFile: async (path) => (await kindOf(path))?.isFile() ?? false,
    isFolder: async (path) => (await kindOf(path))?.isDirectory() ?? false,
    run: (file, args) =>
      new Promise((resolve) => {
        execFile(file, args, { timeout: 10_000, windowsHide: true }, (error, stdout) => {
          if (!error) return resolve({ exitCode: 0, stdout });
          resolve({ exitCode: typeof error.code === "number" ? error.code : -1, stdout });
        });
      }),
  };
}
