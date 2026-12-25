import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { createChangeStamps } from "../filesystem/change-stamps.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { SettingClient, SettingsSnapshot } from "./settings-contract.js";
import { readSettings, type SettingsReadFileSystem } from "./settings-files.js";

export type SettingsWatcher = {
  /** The latest snapshot. While the file can't be used, it keeps the last good values. */
  current(): SettingsSnapshot;
  /** Re-reads the file now; the listener hears about it if anything changed. */
  refresh(): Promise<SettingsSnapshot>;
  close(): void;
};

export type WatchSettingsOptions = {
  /** Resolves every snapshot for this client, its block first. */
  client?: SettingClient;
  fs?: SettingsReadFileSystem;
  debounceMs?: number;
};

/**
 * Watch parent directories because atomic saves replace the file. Starting the watcher never
 * creates missing settings folders.
 */
export async function watchSettings(
  homePath: string,
  onChange: (snapshot: SettingsSnapshot) => void,
  options: WatchSettingsOptions = {},
): Promise<SettingsWatcher> {
  const fs = options.fs ?? nodeFileSystem;
  const debounceMs = options.debounceMs ?? 100;
  const nidoPath = join(homePath, ".nido");
  const settingsDirectory = join(nidoPath, "settings");

  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let directoryWatcher: FSWatcher | undefined;
  let rewatching: Promise<void> = Promise.resolve();
  let pending: Promise<SettingsSnapshot | undefined> = Promise.resolve(undefined);
  let latest: SettingsSnapshot | undefined;
  let lastGood: SettingsSnapshot | undefined;
  // Ignore access-time events so reading settings on Windows can't trigger another read.
  const stamps = createChangeStamps();

  function withLastGood(snapshot: SettingsSnapshot): SettingsSnapshot {
    if (snapshot.status !== "invalid") {
      lastGood = snapshot;
      return snapshot;
    }
    return lastGood
      ? { ...snapshot, values: lastGood.values, sources: lastGood.sources }
      : snapshot;
  }

  function refresh(): Promise<SettingsSnapshot> {
    const next = pending
      .catch(() => undefined)
      .then(async () => {
        const snapshot = withLastGood(await readSettings(homePath, { client: options.client, fs }));
        const changed = latest !== undefined && JSON.stringify(snapshot) !== JSON.stringify(latest);
        latest = snapshot;
        if (changed && !closed) onChange(snapshot);
        return snapshot;
      });
    pending = next;
    return next;
  }

  function schedule(): void {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      // A failed read keeps the last snapshot; the next change or refresh tries again.
      void refresh().catch(() => undefined);
    }, debounceMs);
  }

  /** Runs `then` unless the event left the entry's kind, size and modified time alone. */
  function ifChanged(
    eventType: string,
    folder: string,
    name: string | null,
    then: () => void,
  ): void {
    void stamps
      .changed(eventType, folder, name)
      .catch(() => true)
      .then((changed) => {
        if (changed) then();
      });
  }

  async function attachDirectoryWatcher(): Promise<void> {
    const entry = await fs.stat(settingsDirectory).catch(() => null);
    if (closed) return;
    directoryWatcher?.close();
    directoryWatcher = undefined;
    // The folder may be a new one.
    stamps.forget(settingsDirectory);
    if (entry?.kind !== "directory") return;
    try {
      const watcher = watch(settingsDirectory, { persistent: false }, (event, filename) => {
        if (filename === null || filename === "settings.json") {
          ifChanged(event, settingsDirectory, filename, schedule);
        }
      });
      watcher.on("error", () => {
        watcher.close();
        if (directoryWatcher === watcher) directoryWatcher = undefined;
        schedule();
      });
      directoryWatcher = watcher;
    } catch {
      directoryWatcher = undefined;
    }
    await stamps.seed(settingsDirectory);
    // settings.json may have been written before this watcher attached.
    schedule();
  }

  function rewatchDirectory(): void {
    rewatching = rewatching.then(attachDirectoryWatcher, attachDirectoryWatcher);
  }

  // Watch first, then read, so no change between the two is missed.
  const rewatch = () => {
    rewatchDirectory();
    schedule();
  };
  const homeWatcher = watch(nidoPath, { persistent: false }, (event, filename) => {
    if (filename === null || filename === "settings") ifChanged(event, nidoPath, filename, rewatch);
  });
  homeWatcher.on("error", () => undefined);
  await stamps.seed(nidoPath);
  rewatchDirectory();
  await rewatching;
  const initial = await refresh();

  return {
    current: () => latest ?? initial,
    refresh,
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      homeWatcher.close();
      directoryWatcher?.close();
      directoryWatcher = undefined;
    },
  };
}
