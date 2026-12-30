import { lstat, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// Bun first writes a lockfile from registry metadata, then installs from it without optional
// packages. Both steps skip install scripts and share a fresh cache because Bun trusts cached
// packages without checking their hashes again.

/** How long each step may take. */
export const installStepTimeoutMs = 5 * 60_000;

/** Interval between cache size measurements. */
const downloadSizeEveryMs = 500;

/** For unrecognized failures, `detail` holds the last error line from Bun, if available. */
export type BunInstallFailure =
  | { kind: "unreachable" }
  | { kind: "version-missing" }
  | { kind: "integrity" }
  | { kind: "timeout" }
  | { kind: "disk-full" }
  | { kind: "canceled" }
  | { kind: "failed"; detail: string | null };

export type BunInstallOptions = {
  /** Defaults to the registry configured in Bun. */
  npmRegistry?: string;
  stepTimeoutMs?: number;
  signal?: AbortSignal;
  /** Reports changes in cache size, in bytes. */
  onBytes?: (bytes: number) => void;
  /** Can reject the lockfile before Bun downloads any packages. */
  checkLockfile?: () => Promise<BunInstallFailure | null>;
};

/**
 * Writes `manifest` to `package.json` in `folder` and installs its dependencies. The returned
 * byte count measures the unpacked files in the cache.
 */
export async function bunInstall(
  folder: string,
  manifest: Record<string, unknown>,
  options: BunInstallOptions,
): Promise<{ ok: true; bytes: number } | { ok: false; failure: BunInstallFailure }> {
  await writeFile(path.join(folder, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const cache = path.join(folder, ".cache");
  const env: Record<string, string | undefined> = { ...process.env, BUN_INSTALL_CACHE_DIR: cache };
  if (options.npmRegistry !== undefined) env.BUN_CONFIG_REGISTRY = options.npmRegistry;

  const steps = [
    { args: ["install", "--lockfile-only", "--ignore-scripts"], check: options.checkLockfile },
    { args: ["install", "--frozen-lockfile", "--omit=optional", "--ignore-scripts"] },
  ];
  let bytes = 0;
  const measure = async () => {
    const now = await folderSize(cache);
    if (now === bytes) return;
    bytes = now;
    options.onBytes?.(bytes);
  };
  let measuring = Promise.resolve();
  const sizes = setInterval(() => {
    measuring = measuring.then(measure);
  }, downloadSizeEveryMs);
  try {
    for (const { args, check } of steps) {
      const timeout = AbortSignal.timeout(options.stepTimeoutMs ?? installStepTimeoutMs);
      const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
      const run = Bun.spawn([process.execPath, ...args], {
        cwd: folder,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        signal,
      });
      const [output, errors, code] = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
        run.exited,
      ]);
      if (options.signal?.aborted) return { ok: false, failure: { kind: "canceled" } };
      if (timeout.aborted) return { ok: false, failure: { kind: "timeout" } };
      if (code !== 0) return { ok: false, failure: bunFailure(`${output}\n${errors}`) };
      const refused = await check?.();
      if (refused) return { ok: false, failure: refused };
    }
    clearInterval(sizes);
    await measuring;
    await measure();
    return { ok: true, bytes };
  } finally {
    clearInterval(sizes);
    await measuring;
    await rm(cache, { recursive: true, force: true });
  }
}

/** Counts regular files without following symlinks. Returns zero if the folder is missing. */
export async function folderSize(folder: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(folder, { recursive: true, withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    // Bun may have moved or removed the file since we listed it.
    total += (await lstat(path.join(entry.parentPath, entry.name)).catch(() => null))?.size ?? 0;
  }
  return total;
}

/**
 * Classifies failures by matching Bun error messages. Check the test fixtures when upgrading Bun
 * because the wording can change.
 */
export function bunFailure(output: string): BunInstallFailure {
  if (/Integrity check failed/.test(output)) return { kind: "integrity" };
  if (/\b(?:ENOSPC|NoSpaceLeft)\b|No space left on device/.test(output))
    return { kind: "disk-full" };
  if (/\b(?:ConnectionRefused|DNSResolveFailed)\b/.test(output)) return { kind: "unreachable" };
  if (/No version matching|\b404\b/.test(output)) return { kind: "version-missing" };
  const errors = output.split("\n").filter((line) => line.startsWith("error: "));
  return { kind: "failed", detail: errors.at(-1)?.slice("error: ".length).trim() ?? null };
}
