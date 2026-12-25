import { describe, expect, test } from "bun:test";
import {
  configureCliColor,
  isCliColorEnabled,
  isCliColorMode,
  resolveCliColorEnabled,
} from "./style.js";

describe("CLI color modes", () => {
  test("validates supported color modes", () => {
    expect(isCliColorMode("auto")).toBe(true);
    expect(isCliColorMode("always")).toBe(true);
    expect(isCliColorMode("never")).toBe(true);
    expect(isCliColorMode("sometimes")).toBe(false);
  });

  test("explicit always and never override terminal detection", () => {
    expect(resolveCliColorEnabled("always", { env: { NO_COLOR: "1" }, isTTY: false })).toBe(true);
    expect(resolveCliColorEnabled("never", { env: { FORCE_COLOR: "1" }, isTTY: true })).toBe(false);
  });

  test("exposes the configured color state to terminal renderers", () => {
    configureCliColor("never");
    expect(isCliColorEnabled()).toBe(false);
    configureCliColor("always");
    expect(isCliColorEnabled()).toBe(true);
    configureCliColor("never");
  });

  test("auto respects standard color environment controls", () => {
    expect(resolveCliColorEnabled("auto", { env: { FORCE_COLOR: "1" } })).toBe(true);
    expect(resolveCliColorEnabled("auto", { env: { FORCE_COLOR: "0" }, isTTY: true })).toBe(false);
    expect(resolveCliColorEnabled("auto", { env: { NO_COLOR: "" }, isTTY: true })).toBe(false);
    expect(resolveCliColorEnabled("auto", { env: { CLICOLOR_FORCE: "1" } })).toBe(true);
    expect(resolveCliColorEnabled("auto", { env: { CLICOLOR: "0" }, isTTY: true })).toBe(false);
    expect(resolveCliColorEnabled("auto", { env: { TERM: "dumb" }, isTTY: true })).toBe(false);
  });

  test("auto prefers Bun ANSI detection and falls back to TTY state", () => {
    expect(resolveCliColorEnabled("auto", { env: {}, bunSupportsAnsi: true, isTTY: false })).toBe(
      true,
    );
    expect(resolveCliColorEnabled("auto", { env: {}, bunSupportsAnsi: false, isTTY: true })).toBe(
      false,
    );
    expect(resolveCliColorEnabled("auto", { env: {}, bunSupportsAnsi: null, isTTY: true })).toBe(
      true,
    );
  });
});
