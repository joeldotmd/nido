import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import type { SettingsSnapshot } from "./settings-contract.js";
import { settingsFilePath, updateSettings, type SettingsReadFileSystem } from "./settings-files.js";
import { watchSettings } from "./settings-watch.js";

const WAIT_MS = 3_000;

// macOS merges a new file's creation into its later events for a few seconds. Bun reports those
// as a rename, which always signals, so a just-made file can't show a change to only its access
// time there.
const testUnlessMacOS = test.skipIf(process.platform === "darwin");

function changeRecorder() {
  const seen: SettingsSnapshot[] = [];
  const waiters: Array<(snapshot: SettingsSnapshot) => void> = [];
  return {
    seen,
    onChange(snapshot: SettingsSnapshot) {
      seen.push(snapshot);
      waiters.shift()?.(snapshot);
    },
    next(): Promise<SettingsSnapshot> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no settings change was seen")), WAIT_MS);
        waiters.push((snapshot) => {
          clearTimeout(timer);
          resolve(snapshot);
        });
      });
    },
  };
}

async function withHome(run: (homePath: string) => Promise<void>): Promise<void> {
  const homePath = await mkdtemp(join(tmpdir(), "nido-settings-watch-"));
  try {
    await mkdir(join(homePath, ".nido"));
    await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
    await run(homePath);
  } finally {
    await rm(homePath, { recursive: true, force: true });
  }
}

describe("watchSettings", () => {
  test("starts without creating the settings folder, then sees the first save", async () => {
    await withHome(async (homePath) => {
      const changes = changeRecorder();
      const watcher = await watchSettings(homePath, changes.onChange, { debounceMs: 20 });
      try {
        expect(watcher.current().status).toBe("missing");
        expect(await readdir(join(homePath, ".nido"))).toEqual(["home.json"]);

        const next = changes.next();
        await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
        expect((await next).values["appearance.theme"]).toBe("nido-dark");
        expect(watcher.current().values["appearance.theme"]).toBe("nido-dark");
      } finally {
        watcher.close();
      }
    });
  });

  test("keeps the last good values while the file is broken", async () => {
    await withHome(async (homePath) => {
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      const changes = changeRecorder();
      const watcher = await watchSettings(homePath, changes.onChange, { debounceMs: 20 });
      try {
        let next = changes.next();
        await writeFile(settingsFilePath(homePath), '{ "appearance.theme": ');
        const broken = await next;
        expect(broken.status).toBe("invalid");
        expect(broken.issues[0]?.code).toBe("syntax-error");
        expect(broken.values["appearance.theme"]).toBe("nido-dark");
        expect(broken.sources["appearance.theme"]).toBe("file");

        next = changes.next();
        await writeFile(settingsFilePath(homePath), '{ "appearance.theme": "nido-light" }');
        const fixed = await next;
        expect(fixed.status).toBe("ok");
        expect(fixed.values["appearance.theme"]).toBe("nido-light");
      } finally {
        watcher.close();
      }
    });
  });

  test("resolves every snapshot for its client", async () => {
    await withHome(async (homePath) => {
      const changes = changeRecorder();
      const watcher = await watchSettings(homePath, changes.onChange, {
        client: "cli",
        debounceMs: 20,
      });
      try {
        expect(watcher.current().client).toBe("cli");
        const next = changes.next();
        await updateSettings(homePath, { set: { "files.hideDotfiles": false }, client: "cli" });
        expect(await next).toMatchObject({
          client: "cli",
          values: { "files.hideDotfiles": false },
          sources: { "files.hideDotfiles": "client" },
        });
      } finally {
        watcher.close();
      }
    });
  });

  test("follows the settings folder when it is deleted and created again", async () => {
    await withHome(async (homePath) => {
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      const changes = changeRecorder();
      const watcher = await watchSettings(homePath, changes.onChange, { debounceMs: 20 });
      try {
        let next = changes.next();
        await rm(join(homePath, ".nido", "settings"), { recursive: true });
        expect((await next).status).toBe("missing");

        next = changes.next();
        await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
        expect((await next).values["appearance.theme"]).toBe("nido-dark");

        next = changes.next();
        await updateSettings(homePath, { set: { "appearance.theme": "nido-light" } });
        expect((await next).values["appearance.theme"]).toBe("nido-light");
      } finally {
        watcher.close();
      }
    });
  });

  testUnlessMacOS("doesn't read the file again for a change to only an access time", async () => {
    await withHome(async (homePath) => {
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      const file = settingsFilePath(homePath);
      const folder = join(homePath, ".nido", "settings");
      // Old enough to trust, and in whole seconds, so `utimes` can then move the access time alone.
      const modified = Math.floor(Date.now() / 1000) - 60;
      await utimes(file, modified, modified);
      await utimes(folder, modified, modified);
      let reads = 0;
      const fs: SettingsReadFileSystem = {
        stat: (path) => nodeFileSystem.stat(path),
        readText: (path) => {
          reads += 1;
          return nodeFileSystem.readText(path);
        },
      };
      const changes = changeRecorder();
      const watcher = await watchSettings(homePath, changes.onChange, { debounceMs: 20, fs });
      try {
        // Let the read scheduled at start finish.
        await Bun.sleep(200);
        const before = reads;
        // What Windows reports for a read while its last-access updates are on.
        await utimes(file, modified + 30, modified);
        await utimes(folder, modified + 30, modified);
        await Bun.sleep(200);
        expect(reads).toBe(before);

        const next = changes.next();
        await writeFile(file, '{ "appearance.theme": "nido-light" }');
        expect((await next).values["appearance.theme"]).toBe("nido-light");
      } finally {
        watcher.close();
      }
    });
  });

  test("stops notifying after close", async () => {
    await withHome(async (homePath) => {
      const changes = changeRecorder();
      const watcher = await watchSettings(homePath, changes.onChange, { debounceMs: 20 });
      watcher.close();
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      await Bun.sleep(200);
      expect(changes.seen).toEqual([]);
    });
  });
});
