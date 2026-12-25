import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  HomeLocatorReadError,
  homeLocatorPath,
  readHomeLocator,
  saveHomeLocator,
} from "../setup/home-locator.js";
import { temporaryLocatorEnv } from "../testing/home-locator-env.js";
import { OLDER_LOCATOR_MESSAGE, requireHomePath, resolveHomePath } from "./nido-roots.js";

const noSystemHome = (): string => "";

// Every test passes its own env from temporaryLocatorEnv, so none reads the real user config
// locator on any platform.
async function withHomes(
  run: (paths: {
    homePath: string;
    otherHomePath: string;
    configHome: string;
    env: Record<string, string>;
    locatorPath: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "nido-roots-"));
  try {
    const homePath = join(root, "home");
    const otherHomePath = join(root, "other-home");
    for (const path of [homePath, otherHomePath]) {
      await mkdir(join(path, ".nido"), { recursive: true });
      await writeFile(join(path, ".nido", "home.json"), "{}\n");
    }
    await mkdir(join(homePath, "projects", "nido"), { recursive: true });
    const configHome = join(root, "config");
    const env = temporaryLocatorEnv(configHome);
    await run({
      homePath,
      otherHomePath,
      configHome,
      env,
      // Where `platform: "linux"` looks, as every resolveHomePath call below passes it.
      locatorPath: homeLocatorPath(env, "linux") ?? "",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("homeLocatorPath", () => {
  test("uses the per-OS user config folder from env first", () => {
    const systemHome = () => "/system";
    expect(homeLocatorPath({ HOME: "/u", XDG_CONFIG_HOME: "/x" }, "linux", systemHome)).toBe(
      join("/x", "nido", "home.json"),
    );
    expect(homeLocatorPath({ HOME: "/u", XDG_CONFIG_HOME: "relative" }, "linux", systemHome)).toBe(
      join("/u", ".config", "nido", "home.json"),
    );
    expect(homeLocatorPath({ HOME: "/u" }, "darwin", systemHome)).toBe(
      join("/u", "Library", "Application Support", "nido", "home.json"),
    );
    expect(homeLocatorPath({ USERPROFILE: "/p" }, "win32", systemHome)).toBe(
      join("/p", "AppData", "Roaming", "nido", "home.json"),
    );
    expect(homeLocatorPath({ APPDATA: "/a", USERPROFILE: "/p" }, "win32", systemHome)).toBe(
      join("/a", "nido", "home.json"),
    );
  });

  test("falls back to the system's home folder when env has no usable one", () => {
    const systemHome = () => "/system";
    expect(homeLocatorPath({}, "linux", systemHome)).toBe(
      join("/system", ".config", "nido", "home.json"),
    );
    expect(homeLocatorPath({ HOME: "relative" }, "linux", systemHome)).toBe(
      join("/system", ".config", "nido", "home.json"),
    );
    expect(homeLocatorPath({}, "darwin", systemHome)).toBe(
      join("/system", "Library", "Application Support", "nido", "home.json"),
    );
    expect(homeLocatorPath({}, "win32", systemHome)).toBe(
      join("/system", "AppData", "Roaming", "nido", "home.json"),
    );
    expect(homeLocatorPath({}, "linux", noSystemHome)).toBeNull();
    const throwing = () => {
      throw new Error("no home folder");
    };
    expect(homeLocatorPath({}, "linux", throwing)).toBeNull();
  });
});

describe("resolveHomePath", () => {
  test("uses the saved Home, or none when nothing is saved", async () => {
    await withHomes(async ({ otherHomePath, env, locatorPath }) => {
      expect(await resolveHomePath({ platform: "linux", env })).toBeNull();
      await saveHomeLocator(locatorPath, otherHomePath);
      expect(await resolveHomePath({ platform: "linux", env })).toBe(otherHomePath);
    });
  });

  test("ignores NIDO_HOME, which no longer chooses the Home", async () => {
    await withHomes(async ({ homePath, otherHomePath, env, locatorPath }) => {
      const withOverride = { ...env, NIDO_HOME: otherHomePath };
      expect(await resolveHomePath({ platform: "linux", env: withOverride })).toBeNull();
      await saveHomeLocator(locatorPath, homePath);
      expect(await resolveHomePath({ platform: "linux", env: withOverride })).toBe(homePath);
    });
  });

  test("a file that isn't a locator counts as not set up", async () => {
    await withHomes(async ({ homePath, env, locatorPath }) => {
      await mkdir(dirname(locatorPath), { recursive: true });
      // JSON.stringify, here and below: a Windows path's backslashes must be escaped in JSON.
      for (const other of [
        JSON.stringify({ homePath }),
        '{"schema":"nido.home-locator.v9"}',
        "{",
      ]) {
        await writeFile(locatorPath, other);
        expect(await readHomeLocator(locatorPath)).toEqual({ status: "invalid" });
        expect(await resolveHomePath({ platform: "linux", env })).toBeNull();
      }
    });
  });

  test("rewrites an older Nido's locator that names a Home, keeping the old file", async () => {
    await withHomes(async ({ homePath, configHome, env, locatorPath }) => {
      await mkdir(dirname(locatorPath), { recursive: true });
      for (const older of [
        JSON.stringify({ home_path: homePath, schema: "nido.home-locator.v1", version: 1 }),
        JSON.stringify({ schema: "nido.home-locator.v1", homePath }),
      ]) {
        await rm(join(configHome, "nido"), { recursive: true, force: true });
        await mkdir(dirname(locatorPath), { recursive: true });
        await writeFile(locatorPath, older);
        expect(await readHomeLocator(locatorPath)).toEqual({ status: "older", homePath });
        expect(await requireHomePath({ platform: "linux", env })).toBe(homePath);
        expect(await readHomeLocator(locatorPath)).toEqual({ status: "ok", homePath });
        const backups = (await readdir(join(configHome, "nido"))).filter((name) =>
          name.endsWith(".bak"),
        );
        expect(backups).toHaveLength(1);
        expect(await readFile(join(configHome, "nido", backups[0]!), "utf8")).toBe(older);
      }
    });
  });

  test("an older locator that names no Home asks for nido home use and stays as it was", async () => {
    await withHomes(async ({ homePath, env, locatorPath }) => {
      await mkdir(dirname(locatorPath), { recursive: true });
      for (const older of [
        JSON.stringify({
          home_path: join(homePath, "gone"),
          schema: "nido.home-locator.v1",
          version: 1,
        }),
        JSON.stringify({ home_path: join(homePath, "projects"), schema: "nido.home-locator.v1" }),
        `{"home_path":"relative/home","schema":"nido.home-locator.v1"}`,
      ]) {
        await writeFile(locatorPath, older);
        await expect(resolveHomePath({ platform: "linux", env })).rejects.toThrow(
          OLDER_LOCATOR_MESSAGE,
        );
        expect(await readFile(locatorPath, "utf8")).toBe(older);
      }
    });
  });

  test("an older locator that can't be rewritten asks for nido home use", async () => {
    await withHomes(async ({ homePath, env, locatorPath }) => {
      await mkdir(dirname(locatorPath), { recursive: true });
      const older = JSON.stringify({ home_path: homePath, schema: "nido.home-locator.v1" });
      await writeFile(locatorPath, older);
      const readOnly = {
        ...nodeFileSystem,
        rename: () => Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES" })),
      };
      await expect(resolveHomePath({ platform: "linux", env, fs: readOnly })).rejects.toThrow(
        OLDER_LOCATOR_MESSAGE,
      );
      expect(await readFile(locatorPath, "utf8")).toBe(older);
      expect(await readdir(dirname(locatorPath))).toEqual(["home.json"]);
    });
  });

  test("an older locator stays in place when writing the new one fails, and converts later", async () => {
    await withHomes(async ({ homePath, env, locatorPath }) => {
      await mkdir(dirname(locatorPath), { recursive: true });
      const older = JSON.stringify({ home_path: homePath, schema: "nido.home-locator.v1" });
      await writeFile(locatorPath, older);
      // The disk fills up after the backup copy is made.
      const full = {
        ...nodeFileSystem,
        writeTextExclusive: () =>
          Promise.reject(Object.assign(new Error("ENOSPC"), { code: "ENOSPC" })),
      };
      await expect(resolveHomePath({ platform: "linux", env, fs: full })).rejects.toThrow(
        OLDER_LOCATOR_MESSAGE,
      );
      expect(await readFile(locatorPath, "utf8")).toBe(older);
      expect(await readdir(dirname(locatorPath))).toEqual(["home.json"]);

      expect(await requireHomePath({ platform: "linux", env })).toBe(homePath);
      expect(await readHomeLocator(locatorPath)).toEqual({ status: "ok", homePath });
      const backups = (await readdir(dirname(locatorPath))).filter((name) => name.endsWith(".bak"));
      expect(backups).toHaveLength(1);
      expect(await readFile(join(dirname(locatorPath), backups[0]!), "utf8")).toBe(older);
    });
  });

  test("a saved Home that isn't a Home is an error", async () => {
    await withHomes(async ({ homePath, env, locatorPath }) => {
      const notAHome = join(homePath, "projects");
      await saveHomeLocator(locatorPath, notAHome);
      await expect(resolveHomePath({ platform: "linux", env })).rejects.toThrow(
        `Unable to find your Home at \`${notAHome}\`. If it's on a drive, connect it and try again. If you moved it, run \`nido home use <path>\`.`,
      );
    });
  });

  test("a locator that can't be read gives the reason in plain words", async () => {
    const denied = Object.assign(new Error("EACCES: permission denied, open '/c/nido/home.json'"), {
      code: "EACCES",
    });
    const fs = {
      ...nodeFileSystem,
      async stat() {
        return { kind: "file" as const };
      },
      async readText(): Promise<string> {
        throw denied;
      },
    };
    const locatorPath = join("/c", "nido", "home.json");
    const error = await resolveHomePath({
      platform: "linux",
      env: { XDG_CONFIG_HOME: "/c" },
      fs,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(HomeLocatorReadError);
    expect(error instanceof Error && error.message).toBe(
      `Unable to read your saved Nido Home location (\`${locatorPath}\`): permission denied.`,
    );
    const odd = { ...fs, readText: () => Promise.reject(new Error("strange")) };
    await expect(readHomeLocator(locatorPath, odd)).rejects.toThrow(
      `Unable to read your saved Nido Home location (\`${locatorPath}\`): an unexpected error.`,
    );
    const unknownCode = Object.assign(new Error("cross-device link"), { code: "EXDEV" });
    const crossDevice = { ...fs, readText: () => Promise.reject(unknownCode) };
    await expect(readHomeLocator(locatorPath, crossDevice)).rejects.toThrow(
      `Unable to read your saved Nido Home location (\`${locatorPath}\`): an unexpected error (EXDEV).`,
    );
  });

  test("uses the injected system home folder when env has none", async () => {
    await withHomes(async ({ homePath, configHome, locatorPath }) => {
      await saveHomeLocator(locatorPath, homePath);
      // A system home folder holding the same locator under .config/nido.
      const systemHome = join(configHome, "..", "system-home");
      await mkdir(join(systemHome, ".config", "nido"), { recursive: true });
      await writeFile(
        join(systemHome, ".config", "nido", "home.json"),
        await readFile(locatorPath, "utf8"),
      );
      expect(await resolveHomePath({ platform: "linux", env: {}, homedir: () => systemHome })).toBe(
        homePath,
      );
      expect(
        await resolveHomePath({ platform: "linux", env: {}, homedir: noSystemHome }),
      ).toBeNull();
    });
  });
});

describe("saveHomeLocator", () => {
  test("writes the locator and backs up one in another format instead of replacing it", async () => {
    await withHomes(async ({ homePath, configHome, locatorPath }) => {
      expect(await saveHomeLocator(locatorPath, homePath)).toEqual({});
      expect(await readFile(locatorPath, "utf8")).toBe(
        `${JSON.stringify({ schema: "nido.home-locator.v2", homePath }, null, 2)}\n`,
      );

      await writeFile(locatorPath, '{"old":true}');
      const { backupPath } = await saveHomeLocator(locatorPath, homePath);
      expect(backupPath).toMatch(/home\.json\.[0-9a-f-]+\.bak$/);
      expect(await readFile(backupPath ?? "", "utf8")).toBe('{"old":true}');
      expect(await readHomeLocator(locatorPath)).toEqual({ status: "ok", homePath });
      expect((await readdir(dirname(locatorPath))).length).toBe(2);
    });
  });

  test("keeps a locator in another format, with no backup, when the save fails", async () => {
    await withHomes(async ({ homePath, locatorPath }) => {
      await mkdir(dirname(locatorPath), { recursive: true });
      await writeFile(locatorPath, '{"old":true}');
      const full = {
        ...nodeFileSystem,
        writeTextExclusive: () =>
          Promise.reject(Object.assign(new Error("ENOSPC"), { code: "ENOSPC" })),
      };
      await expect(saveHomeLocator(locatorPath, homePath, full)).rejects.toThrow("ENOSPC");
      expect(await readFile(locatorPath, "utf8")).toBe('{"old":true}');
      expect(await readdir(dirname(locatorPath))).toEqual(["home.json"]);

      const { backupPath } = await saveHomeLocator(locatorPath, homePath);
      expect(await readFile(backupPath ?? "", "utf8")).toBe('{"old":true}');
      expect(await readHomeLocator(locatorPath)).toEqual({ status: "ok", homePath });
    });
  });

  test("moves a folder at the locator path aside, since a file can't replace it", async () => {
    await withHomes(async ({ homePath, locatorPath }) => {
      await mkdir(locatorPath, { recursive: true });
      const { backupPath } = await saveHomeLocator(locatorPath, homePath);
      expect(backupPath).toMatch(/home\.json\.[0-9a-f-]+\.bak$/);
      expect(await readdir(backupPath ?? "")).toEqual([]);
      expect(await readHomeLocator(locatorPath)).toEqual({ status: "ok", homePath });
    });
  });
  test("finds the saved Home where each system keeps it", async () => {
    await withHomes(async ({ homePath, configHome }) => {
      const systemHome = join(configHome, "..", "system-home");
      const macLocator = join(systemHome, "Library", "Application Support", "nido", "home.json");
      await saveHomeLocator(macLocator, homePath);
      expect(
        await resolveHomePath({ platform: "darwin", env: {}, homedir: () => systemHome }),
      ).toBe(homePath);
      const appData = join(configHome, "..", "app-data");
      await saveHomeLocator(join(appData, "nido", "home.json"), homePath);
      expect(await resolveHomePath({ platform: "win32", env: { APPDATA: appData } })).toBe(
        homePath,
      );
    });
  });
});
