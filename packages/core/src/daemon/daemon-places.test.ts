import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  daemonServicePath,
  daemonStateFolder,
  daemonStateKey,
  isDaemonServiceInstalled,
  noDaemonStateFolderMessage,
  webServicePath,
} from "./daemon-places.js";

describe("daemonServicePath", () => {
  test("puts the service where each system's service manager looks", () => {
    expect(daemonServicePath("linux", { env: {}, home: "/u" })).toBe(
      join("/u", ".config", "systemd", "user", "nido-daemon.service"),
    );
    expect(daemonServicePath("darwin", { env: {}, home: "/u" })).toBe(
      join("/u", "Library", "LaunchAgents", "com.nido.daemon.plist"),
    );
    const startup = [
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Startup",
      "nido-daemon.cmd",
    ];
    expect(daemonServicePath("win32", { env: { APPDATA: "/a" }, home: "/u" })).toBe(
      join("/a", ...startup),
    );
    expect(daemonServicePath("win32", { env: {}, home: "/u" })).toBe(
      join("/u", "AppData", "Roaming", ...startup),
    );
  });

  test("has no service path where there's no service", () => {
    expect(daemonServicePath("aix", { env: {}, home: "/u" })).toBeNull();
  });
});

describe("webServicePath", () => {
  test("puts the Web app's service beside the background monitor's", () => {
    expect(webServicePath("linux", { home: "/u" })).toBe(
      join("/u", ".config", "systemd", "user", "nido-web.service"),
    );
    expect(webServicePath("darwin", { home: "/u" })).toBe(
      join("/u", "Library", "LaunchAgents", "com.nido.web.plist"),
    );
    expect(webServicePath("win32", { home: "/u" })).toBeNull();
  });
});

describe("isDaemonServiceInstalled", () => {
  let root: string | undefined;

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  test("says no on a platform with no service, instead of throwing", () => {
    expect(isDaemonServiceInstalled({ platform: "aix" })).toBe(false);
  });

  test("says yes once the service file exists", async () => {
    root = await mkdtemp(join(tmpdir(), "nido-daemon-service-"));
    const targetPath = join(root, "nido-daemon.service");
    expect(isDaemonServiceInstalled({ platform: "linux", targetPath })).toBe(false);
    await writeFile(targetPath, "installed");
    expect(isDaemonServiceInstalled({ platform: "linux", targetPath })).toBe(true);
  });
});

describe("daemonStateFolder", () => {
  // A Home that doesn't exist keys on its path as given, so these never touch real files.
  const home = "/no-such-home/nido";
  const key = (platform: NodeJS.Platform) => daemonStateKey(home, platform);
  const systemHome = () => "/system";
  const place = (env: Record<string, string>, platform: NodeJS.Platform) =>
    daemonStateFolder(home, { env, platform, homedir: systemHome });

  test("uses XDG_STATE_HOME on Linux, and ~/.local/state when it's unset or relative", () => {
    expect(place({ XDG_STATE_HOME: "/x", HOME: "/u" }, "linux")).toBe(
      join("/x", "nido", "daemon", key("linux")),
    );
    expect(place({ XDG_STATE_HOME: "relative", HOME: "/u" }, "linux")).toBe(
      join("/u", ".local", "state", "nido", "daemon", key("linux")),
    );
    expect(place({ HOME: "/u" }, "linux")).toBe(
      join("/u", ".local", "state", "nido", "daemon", key("linux")),
    );
    expect(place({}, "linux")).toBe(
      join("/system", ".local", "state", "nido", "daemon", key("linux")),
    );
  });

  test("uses Application Support on macOS", () => {
    expect(place({ HOME: "/u", XDG_STATE_HOME: "/x" }, "darwin")).toBe(
      join("/u", "Library", "Application Support", "nido", "daemon", key("darwin")),
    );
  });

  test("uses LOCALAPPDATA on Windows, and the profile's AppData\\Local when it's unset", () => {
    expect(place({ LOCALAPPDATA: "/l", USERPROFILE: "/p" }, "win32")).toBe(
      join("/l", "nido", "daemon", key("win32")),
    );
    expect(place({ USERPROFILE: "/p" }, "win32")).toBe(
      join("/p", "AppData", "Local", "nido", "daemon", key("win32")),
    );
  });

  test("has no folder when nothing gives an absolute path", () => {
    const noHome = () => "";
    for (const platform of ["linux", "darwin", "win32"] as const) {
      expect(daemonStateFolder(home, { env: {}, platform, homedir: noHome })).toBeNull();
    }
  });

  test("says what to set when there's no folder", () => {
    expect(noDaemonStateFolderMessage("linux")).toBe(
      "Unable to start the background monitor: no folder for its state. Set `XDG_STATE_HOME` or `HOME`.",
    );
    expect(noDaemonStateFolderMessage("darwin")).toContain("Set `HOME`.");
    expect(noDaemonStateFolderMessage("win32")).toContain("Set `LOCALAPPDATA` or `USERPROFILE`.");
  });
});

describe("daemonStateKey", () => {
  test("is 16 hex characters that differ between Homes", () => {
    const one = daemonStateKey("/no-such-home/one", "linux");
    expect(one).toMatch(/^[0-9a-f]{16}$/);
    expect(daemonStateKey("/no-such-home/two", "linux")).not.toBe(one);
  });

  test("ignores case on Windows and macOS, not on Linux", () => {
    for (const platform of ["win32", "darwin"] as const) {
      expect(daemonStateKey("/No-Such-Home/Nido", platform)).toBe(
        daemonStateKey("/no-such-home/nido", platform),
      );
    }
    expect(daemonStateKey("/No-Such-Home/Nido", "linux")).not.toBe(
      daemonStateKey("/no-such-home/nido", "linux"),
    );
  });
});
