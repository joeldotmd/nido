import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { chatsStateFolder } from "@nido/core";
import { temporaryLocatorEnv } from "@nido/core/testing";
import { CHATS_SERVICE_ENV, chatsServiceLaunch, retryDelay } from "./chats-service.js";

describe("retryDelay", () => {
  test("doubles after each crash in a row, up to the longest wait", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((crashes) => retryDelay(crashes, 1000, 60_000))).toEqual([
      1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000,
    ]);
  });
});

describe("chatsServiceLaunch", () => {
  const home = join("/", "nido-home");
  const env = temporaryLocatorEnv(join("/", "nido-state"));

  test("runs this copy's Chats service for the Home, in Core's Chats state folder", () => {
    const stateFolder = chatsStateFolder(home, { env }) ?? "";
    const launch = chatsServiceLaunch(home, env);
    expect(launch?.stateFolder).toBe(stateFolder);
    expect(launch?.env).toBe(env);
    expect(launch?.command).toEqual([
      process.execPath,
      join(import.meta.dir, "..", "..", "chats", "src", "main.ts"),
      "--home",
      home,
      "--state-dir",
      stateFolder,
    ]);
  });

  test("is off when the environment says so", () => {
    expect(chatsServiceLaunch(home, { ...env, [CHATS_SERVICE_ENV]: "off" })).toBeNull();
  });
});
