import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { devNull } from "node:os";
import { isolatedGitCommand } from "./git-repository.js";

describe("isolatedGitCommand", () => {
  let original: NodeJS.ProcessEnv;

  beforeEach(() => {
    original = process.env;
    process.env = {
      PATH: "/usr/bin",
      HOME: "/home/user",
      XDG_CONFIG_HOME: "/home/user/.config",
      GIT_DIR: "/elsewhere/.git",
      GIT_ALLOW_PROTOCOL: "ext",
      Git_Index_File: "/elsewhere/index",
    };
  });

  afterEach(() => {
    process.env = original;
  });

  // Lists, moves and Chats' checkpoints all run Git with exactly this. An added setting can change
  // what they read or save: `safe.directory` would skip Git's ownership check, and another `HOME`
  // or `core.excludesFile` would drop the user's own ignore settings.
  test("gives Git exactly these arguments and variables", () => {
    expect(isolatedGitCommand("/nest", ["status", "-z"])).toEqual({
      args: [
        "-c",
        `core.hooksPath=${devNull}`,
        "-c",
        "core.fsmonitor=false",
        "-C",
        "/nest",
        "status",
        "-z",
      ],
      env: {
        PATH: "/usr/bin",
        HOME: "/home/user",
        XDG_CONFIG_HOME: "/home/user/.config",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_ALLOW_PROTOCOL: "",
      },
    });
  });
});
