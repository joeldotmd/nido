import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { describe, expect, it } from "vitest";
import {
  settingsSaveBlock,
  settingsSentence,
  settingsStatus,
  settingsStatusMessage,
} from "./settings-status";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const values: SettingsSnapshot["values"] = DEFAULT_SETTING_VALUES;
const sources: SettingsSnapshot["sources"] = DEFAULT_SETTING_SOURCES;
const okSnapshot: SettingsSnapshot = {
  status: "ok",
  revision: null,
  client: null,
  values,
  sources,
  issues: [],
};
const invalidSnapshot: SettingsSnapshot = {
  ...okSnapshot,
  status: "invalid",
  issues: [
    { severity: "error", code: "syntax-error", message: "Missing comma on line 3, column 1." },
    { severity: "error", code: "syntax-error", message: "Value expected on line 4, column 2." },
  ],
};

describe("settingsSaveBlock", () => {
  it("allows saving while the stream is live and the file is usable", () => {
    expect(settingsSaveBlock({ connection: "live", snapshot: okSnapshot })).toBeNull();
    expect(
      settingsSaveBlock({
        connection: "live",
        snapshot: { ...okSnapshot, status: "missing" },
      }),
    ).toBeNull();
  });

  it("waits without a reason while connecting, and until the first snapshot arrives", () => {
    expect(settingsSaveBlock({ connection: "connecting", snapshot: null })).toEqual({
      reason: null,
      brokenFile: false,
    });
    expect(settingsSaveBlock({ connection: "connecting", snapshot: okSnapshot })).toEqual({
      reason: null,
      brokenFile: false,
    });
    expect(settingsSaveBlock({ connection: "live", snapshot: null })).toEqual({
      reason: null,
      brokenFile: false,
    });
  });

  it("says when the API can't be reached, even with a last known snapshot", () => {
    expect(settingsSaveBlock({ connection: "offline", snapshot: okSnapshot })).toEqual({
      reason: "Unable to connect to the server.",
      brokenFile: false,
    });
  });

  it("names the first error and the validate command when settings.json can't be used", () => {
    expect(settingsSaveBlock({ connection: "live", snapshot: invalidSnapshot })).toEqual({
      reason:
        "Fix “settings.json” first: Missing comma on line 3, column 1. Run `nido settings validate` to check it.",
      brokenFile: true,
    });
    expect(
      settingsSaveBlock({ connection: "live", snapshot: { ...invalidSnapshot, issues: [] } }),
    ).toEqual({
      reason: "Run `nido settings validate` to see what to fix in “settings.json”.",
      brokenFile: true,
    });
  });
});

describe("settingsStatus", () => {
  it("names the first error of a usable settings.json", () => {
    const warned: SettingsSnapshot = {
      ...okSnapshot,
      issues: [
        { severity: "warning", code: "unknown-key", message: "Unknown setting." },
        { severity: "error", code: "invalid-value", message: "Theme isn't a theme." },
      ],
    };
    const status = settingsStatus({ connection: "live", snapshot: warned });
    expect(status).toEqual({ kind: "fine", error: "Theme isn't a theme." });
    expect(settingsStatusMessage(status)).toBe("“settings.json”: Theme isn't a theme.");
    expect(settingsSaveBlock({ connection: "live", snapshot: warned })).toBeNull();
  });

  it("has nothing to say about a healthy file", () => {
    const status = settingsStatus({ connection: "live", snapshot: okSnapshot });
    expect(status).toEqual({ kind: "fine", error: undefined });
    expect(settingsStatusMessage(status)).toBeNull();
  });

  it("reports offline before a missing snapshot", () => {
    expect(settingsStatus({ connection: "offline", snapshot: null })).toEqual({ kind: "offline" });
  });
});

describe("settingsSentence", () => {
  it.each([
    ["settings.json isn't a regular file.", "“settings.json” isn't a regular file."],
    [
      "settings.json or a folder above it is a symbolic link. Nido doesn't follow links here; use a regular file.",
      "“settings.json” or a folder above it is a symbolic link. Nido doesn't follow links here. Use a regular file.",
    ],
    [
      "web in settings.json isn't an object. Fix it first; nothing was changed.",
      "web in “settings.json” isn't an object. Fix it first. Nothing was changed.",
    ],
    [
      "settings.json kept changing while Nido was saving. Nothing was changed; try again.",
      "“settings.json” kept changing while Nido was saving. Nothing was changed. Try again.",
    ],
    ["Theme isn't a theme.", "Theme isn't a theme."],
  ])("words %j for the app", (core, app) => {
    expect(settingsSentence(core)).toBe(app);
    expect(settingsSentence(app)).toBe(app);
  });
});
