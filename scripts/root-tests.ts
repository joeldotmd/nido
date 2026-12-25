// Runs the tests that only run as root, as root, so CI checks what Nido does when it runs as root.
// Elsewhere they skip (`test.skipIf(process.getuid?.() !== 0)`).
//
// `bun scripts/root-tests.ts` runs `rootTestFiles` with `bun test` in a rootless Podman container:
// root inside the container, the runner's own account outside it. No sudo, no Docker group. The
// image is Bun's, at the version in `packageManager`. It fails unless at least one test passes and
// none is skipped or fails: a root test that skipped proves nothing. It runs in `Check (Linux)`
// only, and fails when the runner has no Podman.
//
// The checkout is mounted read-only. Root writes only in the container's own /tmp, deleted with
// the container (`--rm`), and the report goes in a folder of its own in the job's temp folder. In a
// rootless container, files root writes there belong to the runner's account outside.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The test files to run as root. Each runs whole. List a file here when it gets a test that only
 * runs as root; `scripts/root-tests.integration.test.ts` fails when the list and the files differ.
 */
export const rootTestFiles = [
  "scripts/root-chown.integration.test.ts",
  "packages/core/src/chats/transcript-write.integration.test.ts",
  "packages/core/src/content/markdown-id-write.integration.test.ts",
  "packages/core/src/content/transfer-links.integration.test.ts",
  "packages/core/src/filesystem/replace-file.integration.test.ts",
];

/** Bun's image at the version in `packageManager` (`bun@1.4.2`), or null when it names none. */
export function bunImage(packageJson: string): string | null {
  const manager: unknown = JSON.parse(packageJson).packageManager;
  const version = typeof manager === "string" ? manager.match(/^bun@(\d+\.\d+\.\d+)$/)?.[1] : null;
  return version ? `docker.io/oven/bun:${version}` : null;
}

/** Bun's images in a `podman images` list other than `image`: older versions to remove. */
export function otherBunImages(list: string, image: string): string[] {
  const repository = image.slice(0, image.lastIndexOf(":") + 1);
  return list
    .split("\n")
    .map((line) => line.trim())
    .filter((name) => name.startsWith(repository) && name !== image);
}

export type Counts = { tests: number; failures: number; skipped: number };

/** The totals in a `bun test --reporter=junit` report, or null when it has none. */
export function readCounts(junit: string): Counts | null {
  const totals = junit.match(/<testsuites\b[^>]*>/)?.[0];
  if (!totals) return null;
  const count = (name: string) => Number(totals.match(new RegExp(`\\b${name}="(\\d+)"`))?.[1]);
  const counts = { tests: count("tests"), failures: count("failures"), skipped: count("skipped") };
  return Object.values(counts).every(Number.isInteger) ? counts : null;
}

/** Why the run doesn't prove the root case, or null when it does. */
export function problem(counts: Counts | null): string | null {
  if (!counts) return "Podman or Bun wrote no test report.";
  if (counts.failures > 0) return `${counts.failures} root test(s) failed.`;
  if (counts.skipped > 0)
    return `${counts.skipped} root test(s) were skipped, so they proved nothing.`;
  if (counts.tests === 0) return "No root test ran.";
  return null;
}

/** How a run that didn't exit with 0 ended, in words. */
function ended(run: ReturnType<typeof spawnSync>): string {
  if (run.error) return run.error.message;
  if (run.signal) return `stopped by ${run.signal}`;
  return `exit status ${run.status ?? "unknown"}`;
}

function main(): number {
  if (process.platform !== "linux") {
    console.error("::error::The root-only tests run on Linux only.");
    return 1;
  }
  if (spawnSync("podman", ["--version"], { stdio: "inherit" }).status !== 0) {
    console.error(
      "::error::This runner needs rootless Podman to run the root-only tests: `podman --version` " +
        "failed. Install podman and uidmap, and give the runner's account subuid and subgid ranges.",
    );
    return 1;
  }
  const image = bunImage(readFileSync("package.json", "utf8"));
  if (!image) {
    console.error("::error::package.json has no `packageManager` of the form bun@x.y.z.");
    return 1;
  }

  const checkout = process.cwd();
  const folder = path.join(process.env.RUNNER_TEMP || tmpdir(), "root-tests");
  const report = path.join(folder, "report.xml");
  mkdirSync(folder, { recursive: true });
  // An old report would speak for this run.
  rmSync(report, { force: true });
  // Runners have no systemd user session, so Podman needs cgroupfs and the runtime folder named.
  // `/run/user/<uid>` exists only with linger on; without it, Podman picks a folder of its own.
  const env = { ...process.env };
  const runtime = `/run/user/${process.getuid!()}`;
  if (!env.XDG_RUNTIME_DIR && existsSync(runtime)) env.XDG_RUNTIME_DIR = runtime;
  const podman = (args: string[], options: Parameters<typeof spawnSync>[2] = {}) =>
    spawnSync("podman", ["--cgroup-manager=cgroupfs", ...args], {
      stdio: "inherit",
      env,
      ...options,
    });
  const run = podman([
    "run",
    "--rm",
    // The tests need no network.
    "--network=none",
    "--security-opt=no-new-privileges",
    `--volume=${checkout}:${checkout}:ro`,
    `--volume=${folder}:${folder}`,
    `--workdir=${checkout}`,
    "--env=TMPDIR=/tmp",
    // No transpiler cache, so Bun writes nothing to the read-only checkout.
    "--env=BUN_RUNTIME_TRANSPILER_CACHE_PATH=0",
    image,
    "bun",
    "test",
    ...rootTestFiles,
    "--reporter=junit",
    `--reporter-outfile=${report}`,
  ]);
  // Podman keeps the image in the runner account's storage, outside `runner.temp`, so the next job
  // needn't pull it again. Keep only this version: remove Bun's other images. Jobs on one machine
  // share that storage, so while another Podman command of this account runs (a job may have just
  // pulled another version), remove nothing; a later run does. Only `pgrep` status 1 means none is
  // running; when it can't tell, a leftover image is better than a removed one.
  const busy = spawnSync("pgrep", ["-u", String(process.getuid!()), "-x", "podman"]).status !== 1;
  const list = busy
    ? null
    : podman(["images", "--format", "{{.Repository}}:{{.Tag}}"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      });
  const old = list ? otherBunImages(String(list.stdout ?? ""), image) : [];
  if (old.length > 0) podman(["rmi", ...old]);

  let junit = "";
  try {
    junit = readFileSync(report, "utf8");
  } catch {
    // No report: `problem` says so.
  }
  const counts = readCounts(junit);
  // The counts say more; a crash after the report was written still fails on the exit status.
  const reason =
    problem(counts) ?? (run.status === 0 ? null : `Podman or Bun didn't finish: ${ended(run)}.`);
  if (reason) {
    console.error(`::error::${reason}`);
    return 1;
  }
  console.log(
    `As root in a rootless container: ${counts!.tests} test(s) passed, none skipped or failed.`,
  );
  return 0;
}

if (import.meta.main) process.exit(main());
