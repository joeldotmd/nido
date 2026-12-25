import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createId,
  daemonStateFolder,
  olderMonitorFolder,
  readContentHistory,
  refreshNestCatalog,
  type DaemonNestHealth,
} from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { refreshCatalogForReadFallback } from "./content-catalog.js";

// A Home with one Nest, cataloged once, and a file added since. A read's own refresh records
// the file; a skipped one doesn't.
let base = "";
let home = "";
let nest = "";
let nestId = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-cli-read-fallback-"));
  home = join(base, "nido");
  nest = join(home, "nests", "notes");
  nestId = createId();
  await mkdir(join(home, ".nido"), { recursive: true });
  await mkdir(join(nest, ".nido"), { recursive: true });
  await writeFile(
    join(home, ".nido", "home.json"),
    JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "notes", path: "nests/notes" }] }),
  );
  await writeFile(
    join(nest, ".nido", "nest.json"),
    JSON.stringify({ version: 1, id: nestId, displayName: "notes", purpose: "personal" }),
  );
  await refreshNestCatalog(nest, { source: "on-demand" });
  await writeFile(join(nest, "new.md"), "added since the last refresh\n");
  env = await useTemporaryHome(temporaryLocatorEnv(join(base, "config")), home);
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** Writes a running monitor's fresh status for this Home, with `nests` as its marks. */
async function monitorRunning(nests: DaemonNestHealth[]): Promise<void> {
  const folder = daemonStateFolder(home, { env }) ?? "";
  const now = new Date().toISOString();
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "status.json"),
    JSON.stringify({
      schema: "nido.daemon-health.v1",
      pid: process.pid,
      state: "running",
      startedAt: now,
      updatedAt: now,
      homePath: home,
      nests,
    }),
  );
}

async function recordedNewFile(): Promise<boolean> {
  return (await readContentHistory(nest)).some((event) => event.path === "new.md");
}

describe("refreshCatalogForReadFallback", () => {
  // Regression: the monitor says running before its startup refresh, and reads skipped their
  // own refresh while it hadn't caught up with their Nest.
  test("refreshes while the monitor hasn't caught up with this Nest", async () => {
    await monitorRunning([]);
    await refreshCatalogForReadFallback({ cwd: nest, env });
    expect(await recordedNewFile()).toBe(true);

    await writeFile(join(nest, "later.md"), "added while a change is pending\n");
    await monitorRunning([{ id: nestId, slug: "notes", pendingSince: new Date().toISOString() }]);
    await refreshCatalogForReadFallback({ cwd: nest, env });
    expect((await readContentHistory(nest)).some((event) => event.path === "later.md")).toBe(true);
  });

  test("leaves the refresh to the monitor when it's up to date with this Nest", async () => {
    await monitorRunning([
      { id: nestId, slug: "notes", lastReconcileAt: new Date().toISOString() },
    ]);
    await refreshCatalogForReadFallback({ cwd: nest, env });
    expect(await recordedNewFile()).toBe(false);
  });

  // Regression: a status it couldn't read made the read fail instead of refreshing.
  test("refreshes when the monitor's status can't be read", async () => {
    const folder = daemonStateFolder(home, { env }) ?? "";
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "status.json"), "{ not json");
    await refreshCatalogForReadFallback({ cwd: nest, env });
    expect(await recordedNewFile()).toBe(true);
  });

  // Regression: each read started a process to look for an older monitor, which it never uses.
  test.skipIf(process.platform === "win32")(
    "doesn't look up an older monitor's process",
    async () => {
      await mkdir(olderMonitorFolder(home), { recursive: true });
      await writeFile(
        join(olderMonitorFolder(home), "status.json"),
        JSON.stringify({
          schema: "nido.daemon-health.v1",
          pid: process.pid,
          state: "running",
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          homePath: home,
          nests: [],
        }),
      );
      // A `ps` first on the PATH that notes each call.
      const bin = join(base, "bin");
      const calls = join(base, "ps-calls");
      await mkdir(bin);
      await writeFile(join(bin, "ps"), `#!/bin/sh\necho "$@" >> "${calls}"\nexit 1\n`);
      await chmod(join(bin, "ps"), 0o755);
      const path = process.env.PATH;
      process.env.PATH = `${bin}:${path}`;
      try {
        await monitorRunning([
          { id: nestId, slug: "notes", lastReconcileAt: new Date().toISOString() },
        ]);
        await refreshCatalogForReadFallback({ cwd: nest, env });
      } finally {
        process.env.PATH = path;
      }
      expect(await readFile(calls, "utf8").catch(() => "")).toBe("");
    },
  );
});
