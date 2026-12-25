import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { homeLocatorPath } from "./home-locator.js";
import { parseTrustedHosts, webEnvPath } from "./web-env.js";

describe("webEnvPath", () => {
  test("sits beside the saved Home's locator", () => {
    const env = { HOME: "/home/owner" };
    expect(webEnvPath(env, "linux")).toBe(join("/home/owner", ".config", "nido", "web.env"));
    expect(homeLocatorPath(env, "linux")).toBe(join("/home/owner", ".config", "nido", "home.json"));
    expect(webEnvPath({ XDG_CONFIG_HOME: "/x" }, "linux")).toBe(join("/x", "nido", "web.env"));
  });

  test("is null without a config folder", () => {
    expect(webEnvPath({}, "linux", () => "")).toBeNull();
  });
});

describe("parseTrustedHosts", () => {
  test("splits on commas, trims and lowers each name, and drops empty ones", () => {
    expect(parseTrustedHosts(" Nido.Example.com , .Tunnel.example,, ")).toEqual([
      "nido.example.com",
      ".tunnel.example",
    ]);
    expect(parseTrustedHosts(undefined)).toEqual([]);
  });
});
