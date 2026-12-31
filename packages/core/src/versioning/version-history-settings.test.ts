// Check the defaults for missing or invalid settings. A bad default can put private files
// in the wrong history.
import { describe, expect, test } from "bun:test";
import { NestMetadataSchema } from "../setup/execution/metadata.js";
import { createId } from "../utils/id.js";
import {
  DEFAULT_EXCLUDE_PATTERNS,
  defaultVersionHistorySettings,
  parseVersionHistorySettings,
  type SettingWarning,
  type VersionHistorySettings,
} from "./version-history-settings.js";

const MB = 1024 * 1024;

/** The settings that aren't at their default, and the warnings. */
function parsed(value: unknown): {
  changed: Partial<VersionHistorySettings>;
  warnings: SettingWarning[];
} {
  const { settings, warnings } = parseVersionHistorySettings(value);
  const defaults = new Map<string, unknown>(Object.entries(defaultVersionHistorySettings()));
  const changed = Object.fromEntries(
    Object.entries(settings).filter(([key, set]) => !Bun.deepEquals(set, defaults.get(key))),
  );
  return { changed, warnings };
}

describe("parseVersionHistorySettings", () => {
  test("gives every default when nothing is set", () => {
    const settings: VersionHistorySettings = {
      enabled: false,
      saveDelayMinutes: 2,
      maximumDelayMinutes: 10,
      sizeLimitBytes: 50 * MB,
      excludePatterns: DEFAULT_EXCLUDE_PATTERNS,
      excludeGitIgnored: true,
      deviceOnlyFolders: [],
      brainFolders: ["profile", "memory"],
      repositories: new Map(),
      warningLimitGB: 5,
    };
    expect(defaultVersionHistorySettings()).toEqual(settings);
    expect(parseVersionHistorySettings(undefined)).toEqual({ settings, warnings: [] });
    expect(parseVersionHistorySettings({})).toEqual({ settings, warnings: [] });
  });

  test("keeps the approved list of excluded patterns", () => {
    expect(DEFAULT_EXCLUDE_PATTERNS).toEqual([
      "**/.DS_Store",
      "**/node_modules",
      "**/__pycache__",
      "**/.pytest_cache",
      "**/*.swp",
      "**/~$*",
      "**/.obsidian/workspace*.json",
      "**/.stfolder",
      "**/.stversions",
      "**/.trash",
      "**/.env",
      "**/*.pem",
      "**/*.key",
    ]);
  });

  test("reads every setting, and a list replaces the default list", () => {
    expect(
      parseVersionHistorySettings({
        enabled: true,
        saveDelayMinutes: 10,
        maximumDelayMinutes: 60,
        sizeLimitMB: 10,
        excludePatterns: ["**/*.log"],
        excludeGitIgnored: false,
        deviceOnlyFolders: ["private", "work/letters"],
        brainFolders: [],
        repositories: { "code/website": "save-files", "code/tool": "own-git" },
        warningLimitGB: 0.5,
      }),
    ).toEqual({
      settings: {
        enabled: true,
        saveDelayMinutes: 10,
        maximumDelayMinutes: 60,
        sizeLimitBytes: 10 * MB,
        excludePatterns: ["**/*.log"],
        excludeGitIgnored: false,
        deviceOnlyFolders: ["private", "work/letters"],
        brainFolders: [],
        repositories: new Map([
          ["code/website", "save-files"],
          ["code/tool", "own-git"],
        ]),
        warningLimitGB: 0.5,
      },
      warnings: [],
    });
  });

  test("takes null as no size limit, and ignores keys it doesn't know", () => {
    expect(parsed({ sizeLimitMB: null, later: { a: 1 } })).toEqual({
      changed: { sizeLimitBytes: null },
      warnings: [],
    });
  });

  test.each([
    ["enabled", "true"],
    ["enabled", null],
    ["saveDelayMinutes", 0],
    ["saveDelayMinutes", 61],
    ["saveDelayMinutes", 1.5],
    ["maximumDelayMinutes", 1],
    ["maximumDelayMinutes", 1441],
    ["sizeLimitMB", 0],
    ["sizeLimitMB", 2.5],
    ["sizeLimitMB", "50"],
    ["excludePatterns", "**/*.log"],
    ["excludeGitIgnored", "no"],
    ["deviceOnlyFolders", "private"],
    ["brainFolders", null],
    ["repositories", ["code"]],
    ["warningLimitGB", 0],
  ])("uses the default for %s when it's %j, with a warning", (key, value) => {
    expect(parsed({ [key]: value })).toEqual({ changed: {}, warnings: [{ key, value }] });
  });

  test("one wrong setting leaves the others as they are", () => {
    expect(parsed({ sizeLimitMB: -1, deviceOnlyFolders: ["private"] })).toEqual({
      changed: { deviceOnlyFolders: ["private"] },
      warnings: [{ key: "sizeLimitMB", value: -1 }],
    });
  });

  test("uses every default when the whole value isn't an object", () => {
    for (const value of [null, [], "nido"]) {
      expect(parsed(value)).toEqual({ changed: {}, warnings: [{ key: "versionHistory", value }] });
    }
  });

  test("the maximum delay is never shorter than the save delay", () => {
    expect(parsed({ saveDelayMinutes: 30 }).changed).toEqual({
      saveDelayMinutes: 30,
      maximumDelayMinutes: 30,
    });
    expect(parsed({ saveDelayMinutes: 30, maximumDelayMinutes: 20 })).toEqual({
      changed: { saveDelayMinutes: 30, maximumDelayMinutes: 30 },
      warnings: [{ key: "maximumDelayMinutes", value: 20 }],
    });
  });

  // Dropping the whole list would send the other private folders to the main history.
  test("one wrong entry leaves the rest of its list in place", () => {
    expect(
      parsed({
        deviceOnlyFolders: ["private", "../other", 7],
        excludePatterns: ["**/*.log", "!keep.md", "build/"],
        brainFolders: ["memory", "episodes"],
        repositories: { "code/site": "save-files", "code/tool": "skip", "/abs": "save-files" },
      }),
    ).toEqual({
      changed: {
        deviceOnlyFolders: ["private"],
        excludePatterns: ["**/*.log"],
        brainFolders: ["memory"],
        repositories: new Map([["code/site", "save-files"]]),
      },
      warnings: [
        { key: "excludePatterns", value: "!keep.md" },
        { key: "excludePatterns", value: "build/" },
        { key: "deviceOnlyFolders", value: "../other" },
        { key: "deviceOnlyFolders", value: 7 },
        { key: "brainFolders", value: "episodes" },
        { key: "repositories", value: "code/tool" },
        { key: "repositories", value: "/abs" },
      ],
    });
  });

  // Rejecting a trailing slash would send the folder's files to the main history.
  test("a device-only folder may end with slashes", () => {
    expect(parsed({ deviceOnlyFolders: ["private/", "work/letters//"] })).toEqual({
      changed: { deviceOnlyFolders: ["private", "work/letters"] },
      warnings: [],
    });
  });

  test("a repository's path may end with slashes", () => {
    expect(
      parsed({ repositories: { "code/site/": "save-files", "code/tool//": "own-git" } }),
    ).toEqual({
      changed: {
        repositories: new Map([
          ["code/site", "save-files"],
          ["code/tool", "own-git"],
        ]),
      },
      warnings: [],
    });
  });

  test("takes only folders inside the Nest", () => {
    const wrong = ["", "/", "/a", "a//b", "a\\b", ".", "a/./b", "a/../b", "a/.GIT/b"];
    expect(parsed({ deviceOnlyFolders: [...wrong, "a b/ç", ".hidden"] })).toEqual({
      changed: { deviceOnlyFolders: ["a b/ç", ".hidden"] },
      warnings: wrong.map((value) => ({ key: "deviceOnlyFolders", value })),
    });
  });
});

test("a Nest's record keeps its version history settings, also when one is wrong", () => {
  const record = { version: 1, id: createId(), displayName: "Work", purpose: "work" };
  const versionHistory = { enabled: "later", later: true };
  expect(NestMetadataSchema.parse({ ...record, versionHistory })).toMatchObject({ versionHistory });
  expect(NestMetadataSchema.safeParse(record).success).toBe(true);
});
