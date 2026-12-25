// Share Bun downloads and Playwright browsers across jobs and branches in one folder per
// self-hosted runner machine, outside job work and temp folders. Runners on the same machine can
// share it without an extra lock because Bun supports concurrent installs and Playwright locks its
// own.
//
// `bun scripts/runner-cache.ts start` selects and cleans the folder
// (`scripts/runner-cache-cleanup.ts`), then writes BUN_INSTALL_CACHE_DIR and
// PLAYWRIGHT_BROWSERS_PATH to $GITHUB_ENV. Use only Bun and Node built-ins because this runs
// before `bun install`.
import { appendFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { bunCacheFor, type Log } from "./runner-cache-cleanup.js";

/** Every limit of the runner cache, in one place. */
export const limits = {
  // This lockfile's packages take about 0.7 GB, so 2 GB holds a few lockfiles' worth.
  bunCacheGB: 2,
  // A replaced Bun cache generation is deleted after this long. It must outlast the longest job:
  // keep it above the largest `timeout-minutes` in `.github/workflows/ci.yml` (50, Journeys).
  replacedBunCacheMinutes: 60,
};

/** The machine's cache folder: the runner user's cache folder for this OS, plus `nido-ci`. */
export function cacheRoot(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
): string {
  if (platform === "win32") {
    if (!env.LOCALAPPDATA)
      throw new Error("Unable to find the cache folder: LOCALAPPDATA is unset.");
    return path.win32.join(env.LOCALAPPDATA, "nido-ci");
  }
  if (!env.HOME) throw new Error("Unable to find the cache folder: HOME is unset.");
  if (platform === "darwin") return path.posix.join(env.HOME, "Library", "Caches", "nido-ci");
  return path.posix.join(env.XDG_CACHE_HOME || path.posix.join(env.HOME, ".cache"), "nido-ci");
}

/**
 * A line for the job's log. GitHub Actions shows a `::warning::` line as a warning in the run's
 * summary. It needs `%`, CR and LF escaped.
 */
export function logLine(line: string, level?: "warning"): string {
  if (!level) return line;
  return `::${level}::${line.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`;
}

async function start(env: Record<string, string | undefined>, log: Log) {
  const root = cacheRoot(process.platform, env);
  await mkdir(root, { recursive: true });
  log(`Using the runner cache in ${root}.`);
  const bun = await bunCacheFor(
    root,
    { limitBytes: limits.bunCacheGB * 1e9, replacedMs: limits.replacedBunCacheMinutes * 60_000 },
    log,
  );
  if (env.GITHUB_ENV) {
    appendFileSync(
      env.GITHUB_ENV,
      `BUN_INSTALL_CACHE_DIR=${bun}\nPLAYWRIGHT_BROWSERS_PATH=${path.join(root, "ms-playwright")}\n`,
    );
  }
}

if (import.meta.main) {
  const command = process.argv[2];
  if (command === "start")
    await start(process.env, (line, level) => console.log(logLine(line, level)));
  else {
    console.error("Usage: bun scripts/runner-cache.ts start");
    process.exit(2);
  }
}
