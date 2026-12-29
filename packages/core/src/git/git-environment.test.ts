import { describe, expect, test } from "bun:test";
import { devNull } from "node:os";
import {
  GIT_NULL_PATH,
  isolatedGitConfigArgs,
  isolatedGitEnv,
  syncedGitConfigArgs,
} from "./git-environment.js";

describe("isolatedGitEnv", () => {
  test("keeps PATH and drops every other variable, GIT_* included", () => {
    const env = isolatedGitEnv(
      {
        PATH: "/usr/bin",
        TMPDIR: "/tmp",
        HOME: "/home/user",
        GIT_DIR: "/elsewhere/.git",
        GIT_WORK_TREE: "/elsewhere",
        GIT_INDEX_FILE: "/elsewhere/index",
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "core.autocrlf",
        GIT_CONFIG_VALUE_0: "true",
        GIT_OBJECT_DIRECTORY: "/elsewhere/objects",
        SSH_AUTH_SOCK: "/run/agent",
        UNSET: undefined,
      },
      "linux",
    );
    expect(env).toEqual({
      PATH: "/usr/bin",
      TMPDIR: "/tmp",
      LC_ALL: "C",
      HOME: GIT_NULL_PATH,
      XDG_CONFIG_HOME: GIT_NULL_PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: GIT_NULL_PATH,
      GIT_CONFIG_SYSTEM: GIT_NULL_PATH,
      GIT_ATTR_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_ALLOW_PROTOCOL: "",
    });
  });

  test("keeps what Windows programs need, whatever the case of the name", () => {
    const env = isolatedGitEnv(
      { Path: "C:\\Git\\cmd", SystemRoot: "C:\\Windows", ComSpec: "cmd.exe", GIT_DIR: "x" },
      "win32",
    );
    expect(env.Path).toBe("C:\\Git\\cmd");
    expect(env.SystemRoot).toBe("C:\\Windows");
    expect(env.ComSpec).toBe("cmd.exe");
    expect(env.GIT_DIR).toBeUndefined();
  });

  test("lets a caller add variables but not override the isolation", () => {
    const env = isolatedGitEnv({ PATH: "/usr/bin" }, "linux", {
      GIT_INDEX_FILE: "/v/nests/x/main.index",
      GIT_CONFIG_GLOBAL: "/home/user/.gitconfig",
      GIT_ALLOW_PROTOCOL: "ext:file",
      HOME: "/home/user",
    });
    expect(env.GIT_INDEX_FILE).toBe("/v/nests/x/main.index");
    expect(env.GIT_CONFIG_GLOBAL).toBe(GIT_NULL_PATH);
    expect(env.GIT_ALLOW_PROTOCOL).toBe("");
    expect(env.HOME).toBe(GIT_NULL_PATH);
  });

  test("allows copies between local folders only when the caller asks", () => {
    expect(isolatedGitEnv({}, "linux").GIT_ALLOW_PROTOCOL).toBe("");
    expect(isolatedGitEnv({}, "linux", {}, "file").GIT_ALLOW_PROTOCOL).toBe("file");
  });
});

describe("isolatedGitConfigArgs", () => {
  test("switches off hooks, fsmonitor, signing, line-ending changes and outside attributes", () => {
    const args = isolatedGitConfigArgs();
    const settings = args.filter((arg) => arg !== "-c");
    expect(args.length).toBe(settings.length * 2);
    expect(settings).toContain(`core.hooksPath=${devNull}`);
    expect(settings).toContain("core.fsmonitor=false");
    expect(settings).toContain(`core.attributesFile=${GIT_NULL_PATH}`);
    expect(settings).toContain(`core.excludesFile=${GIT_NULL_PATH}`);
    expect(settings).toContain("core.autocrlf=false");
    expect(settings).toContain("commit.gpgSign=false");
    expect(settings).toContain("core.longpaths=true");
    expect(settings).toContain("gc.auto=0");
    expect(settings).toContain("core.protectHFS=true");
    expect(settings).toContain("core.protectNTFS=true");
  });

  test("points nothing at a file in the Home that another account could write", () => {
    const settings = isolatedGitConfigArgs().filter((arg) => arg !== "-c");
    const env = isolatedGitEnv({}, "linux");
    for (const value of [...settings, ...Object.values(env)]) {
      expect(value).not.toContain(".nido");
    }
  });

  test("trusts the history, with forward slashes", () => {
    const settings = isolatedGitConfigArgs("C:\\Home\\.nido\\versioning\\home.git");
    expect(settings).toContain("safe.directory=C:/Home/.nido/versioning/home.git");
  });
});

describe("syncedGitConfigArgs", () => {
  test.each([
    ["2.32.0", ["-c", "core.fsyncObjectFiles=true"]],
    ["2.35.9", ["-c", "core.fsyncObjectFiles=true"]],
    ["2.36.0", ["-c", "core.fsync=loose-object,reference", "-c", "core.fsyncMethod=batch"]],
    ["3.0.0", ["-c", "core.fsync=loose-object,reference", "-c", "core.fsyncMethod=batch"]],
  ])("uses the setting Git %s knows", (version, args) => {
    expect(syncedGitConfigArgs(version)).toEqual(args);
  });
});
