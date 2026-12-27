import { describe, expect, test } from "bun:test";
import { evaluateSettingsText } from "./settings-evaluate.js";
import { defaultSettings } from "./settings-keys.js";

describe("evaluateSettingsText", () => {
  test("empty text and an empty object give every default", () => {
    for (const text of ["", "  \n", "{}", "\uFEFF{}"]) {
      const result = evaluateSettingsText(text);
      expect(result.readable).toBe(true);
      expect(result.values).toEqual(defaultSettings());
      expect(result.issues).toEqual([]);
      expect(Object.values(result.sources).every((source) => source === "default")).toBe(true);
    }
  });

  test("drops the Folders part an older pages.sortOrder has, with no issue", () => {
    // The published schema accepts it too, so editors and agents see the file as valid.
    const result = evaluateSettingsText(
      '{ "pages.sortOrder": { "by": "modified", "direction": "descending", "folders": "first" } }',
    );
    expect(result.values["pages.sortOrder"]).toEqual({ by: "modified", direction: "descending" });
    expect(result.sources["pages.sortOrder"]).toBe("file");
    expect(result.issues).toEqual([]);
    // explorer.sortOrder keeps its Folders part.
    const explorer = evaluateSettingsText(
      '{ "explorer.sortOrder": { "by": "name", "direction": "ascending", "folders": "last" } }',
    );
    expect(explorer.values["explorer.sortOrder"].folders).toBe("last");
  });

  test("uses activityBar.order only when layout.views is absent", () => {
    const old = '"activityBar.order": ["chats", "explorer"]';
    const result = evaluateSettingsText(`{ ${old} }`);
    expect(result.values["layout.views"]).toEqual({
      left: ["chats", "explorer"],
      right: ["details"],
    });
    expect(result.sources["layout.views"]).toBe("file");
    expect(result.issues).toEqual([]);

    const both = evaluateSettingsText(
      `{ ${old}, "layout.views": { "left": ["pages"], "right": ["explorer"] } }`,
    );
    expect(both.values["layout.views"]).toEqual({ left: ["pages"], right: ["explorer"] });
    expect(both.issues).toMatchObject([{ severity: "warning", key: "activityBar.order" }]);

    const invalid = evaluateSettingsText('{ "activityBar.order": ["search"] }');
    expect(invalid.values).toEqual(defaultSettings());
    expect(invalid.issues).toMatchObject([
      { severity: "error", code: "invalid-value", key: "activityBar.order" },
    ]);
  });

  test("reads comments and trailing commas, and ignores $schema", () => {
    const result = evaluateSettingsText(`{
  "$schema": "./settings.schema.json",
  // dark at night
  "appearance.theme": "nido-dark",
}
`);
    expect(result.readable).toBe(true);
    expect(result.values["appearance.theme"]).toBe("nido-dark");
    expect(result.sources["appearance.theme"]).toBe("file");
    expect(result.sources["appearance.fileIconTheme"]).toBe("default");
    expect(result.issues).toEqual([]);
  });

  test("an invalid value falls back to its own default and keeps the other keys", () => {
    const result = evaluateSettingsText(
      '{ "appearance.theme": "dark", "appearance.fileIconTheme": "modern-file-icons" }',
    );
    expect(result.readable).toBe(true);
    expect(result.values["appearance.theme"]).toBe("nido-light");
    expect(result.sources["appearance.theme"]).toBe("default");
    expect(result.sources["appearance.fileIconTheme"]).toBe("file");
    expect(result.issues).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "invalid-value",
        key: "appearance.theme",
      }),
    ]);
  });

  test("unknown keys are warnings, not errors", () => {
    const result = evaluateSettingsText('{ "appearance.themes": "nido-dark" }');
    expect(result.readable).toBe(true);
    expect(result.issues).toEqual([
      {
        severity: "warning",
        code: "unknown-key",
        key: "appearance.themes",
        message: 'Unknown setting "appearance.themes" is ignored.',
      },
    ]);
  });

  test("validates icon overrides by role ID and icon library", () => {
    const valid = evaluateSettingsText(
      JSON.stringify({
        "appearance.iconOverrides": {
          "nido-default": {
            "ui.action.close": { library: "lucide", name: "x" },
            "nido.page": { library: "solar", name: "file-text", active: "bold" },
          },
        },
      }),
    );
    expect(valid.issues).toEqual([]);
    expect(valid.sources["appearance.iconOverrides"]).toBe("file");

    for (const overrides of [
      { "nido-default": { close: { library: "lucide", name: "x" } } },
      { "nido-default": { "ui.action.close": { library: "feather", name: "x" } } },
      { "nido-default": { "ui.action.close": { library: "lucide", name: "x", size: 4 } } },
    ]) {
      const invalid = evaluateSettingsText(
        JSON.stringify({ "appearance.iconOverrides": overrides }),
      );
      expect(invalid.values["appearance.iconOverrides"]).toEqual({});
      expect(invalid.issues[0]?.code).toBe("invalid-value");
    }
  });

  test("an unknown icon role is a warning and only that role is dropped", () => {
    const result = evaluateSettingsText(
      JSON.stringify({
        "appearance.iconOverrides": {
          "nido-default": {
            "ui.action.close": { library: "lucide", name: "x" },
            "ui.serach": { library: "lucide", name: "search" },
          },
        },
      }),
    );
    expect(result.readable).toBe(true);
    expect(result.values["appearance.iconOverrides"]).toEqual({
      "nido-default": { "ui.action.close": { library: "lucide", name: "x" } },
    });
    expect(result.sources["appearance.iconOverrides"]).toBe("file");
    expect(result.issues).toEqual([
      {
        severity: "warning",
        code: "unknown-icon-role",
        key: "appearance.iconOverrides",
        message:
          'Unknown icon role "ui.serach" in appearance.iconOverrides.nido-default is ignored.',
      },
    ]);
  });

  test("a syntax error makes the whole file unreadable and reports where", () => {
    const result = evaluateSettingsText('{\n  "appearance.theme": "nido-dark"\n  "x": 1\n}');
    expect(result.readable).toBe(false);
    expect(result.values).toEqual(defaultSettings());
    expect(result.issues).toEqual([
      {
        severity: "error",
        code: "syntax-error",
        line: 3,
        column: 3,
        message: "Missing comma on line 3, column 3.",
      },
    ]);
  });

  test("syntax errors use plain wording, and say when the file ends too early", () => {
    for (const [text, message] of [
      ["{ oops }", "Unexpected character on line 1, column 3."],
      ['{\n  "appearance.theme": "nido-dark"\n', "Missing closing } at the end of the file."],
      ['{ "appearance.theme": \n', "Missing value at the end of the file."],
      ['{ "appearance.theme": "nido-dark }', "Unclosed string on line 1, column 23."],
    ]) {
      expect(evaluateSettingsText(text ?? "").issues[0]?.message).toBe(message);
    }
  });

  test("a top level that isn't an object is unreadable", () => {
    for (const text of ["[]", '"nido-dark"', "null", "3"]) {
      const result = evaluateSettingsText(text);
      expect(result.readable).toBe(false);
      expect(result.issues[0]?.code).toBe("not-an-object");
    }
  });

  describe("client blocks", () => {
    const text = `{
  "files.hideDotfiles": false,
  "files.hide": ["**/*.log"],
  "[cli]": { "files.hideGitIgnored": true, "files.hide": [] },
  "[web]": { "files.hideDotfiles": true }
}`;

    test("a client's block wins over the shared value, key by key", () => {
      const cli = evaluateSettingsText(text, "cli");
      expect(cli.issues).toEqual([]);
      expect(cli.values["files.hideDotfiles"]).toBe(false);
      expect(cli.values["files.hideGitIgnored"]).toBe(true);
      expect(cli.values["files.hide"]).toEqual([]);
      expect(cli.sources).toMatchObject({
        "files.hideDotfiles": "file",
        "files.hideGitIgnored": "client",
        "files.hide": "client",
        "appearance.theme": "default",
      });

      expect(evaluateSettingsText(text, "web").values["files.hideDotfiles"]).toBe(true);
      const shared = evaluateSettingsText(text);
      expect(shared.values["files.hideGitIgnored"]).toBe(false);
      expect(shared.values["files.hide"]).toEqual(["**/*.log"]);
    });

    test("an unknown client and a shared-only key are warnings and ignored", () => {
      const result = evaluateSettingsText(
        '{ "[phone]": { "files.hideDotfiles": false }, "[cli]": { "appearance.theme": "nido-dark", "files.hidden": [] } }',
        "cli",
      );
      expect(result.values).toEqual(defaultSettings());
      expect(result.issues).toEqual([
        {
          severity: "warning",
          code: "unknown-client",
          key: "[phone]",
          message: "Unknown client block [phone] is ignored. Use [web] or [cli].",
        },
        {
          severity: "warning",
          code: "not-client-overridable",
          key: "appearance.theme",
          message: "appearance.theme is the same for every client, so it is ignored in [cli].",
        },
        {
          severity: "warning",
          code: "unknown-key",
          key: "files.hidden",
          message: 'Unknown setting "files.hidden" in [cli] is ignored.',
        },
      ]);
    });

    test("a block that isn't an object is an error and ignored", () => {
      const result = evaluateSettingsText('{ "[cli]": true }', "cli");
      expect(result.values).toEqual(defaultSettings());
      expect(result.issues).toEqual([
        {
          severity: "error",
          code: "invalid-value",
          key: "[cli]",
          message: "[cli] must be an object. It is ignored.",
        },
      ]);
    });
  });

  test("a hide pattern that can't be used is an invalid-pattern error on its key", () => {
    const result = evaluateSettingsText(
      '{ "files.hide": ["**/*.log", "/build"], "[cli]": { "files.hide": ["*.{a,b"] } }',
      "cli",
    );
    expect(result.values["files.hide"]).toEqual(defaultSettings()["files.hide"]);
    expect(result.issues).toEqual([
      {
        severity: "error",
        code: "invalid-pattern",
        key: "files.hide",
        message:
          'files.hide: Pattern "/build" starts with "/"; patterns match paths inside the Nest. Using the default.',
      },
      {
        severity: "error",
        code: "invalid-pattern",
        key: "files.hide",
        message: '[cli] files.hide: Pattern "*.{a,b" has a "{" without its "}". It is ignored.',
      },
    ]);
  });

  test("validates the sort order and size keys", () => {
    const result = evaluateSettingsText(`{
  "explorer.sortOrder": { "by": "size", "direction": "descending", "folders": "mixed" },
  "pages.sortOrder": { "by": "size" },
  "source.warnAboveMB": 0,
  "pages.warnAboveBlocks": 0
}`);
    expect(result.values["explorer.sortOrder"]).toEqual({
      by: "size",
      direction: "descending",
      folders: "mixed",
    });
    expect(result.values["pages.warnAboveBlocks"]).toBe(0);
    expect(result.issues.map((issue) => [issue.code, issue.key])).toEqual([
      ["invalid-value", "pages.sortOrder"],
      ["invalid-value", "source.warnAboveMB"],
    ]);
    expect(result.issues[0]?.message).toBe(
      'pages.sortOrder: "direction" must be one of "ascending", "descending". Using the default.',
    );
  });

  test("a crossed pair of Source mode limits is an issue, and both limits use their defaults", () => {
    const result = evaluateSettingsText(`{
  "source.warnAboveMB": 60,
  "source.downloadOnlyAboveMB": 40
}`);
    expect(result.readable).toBe(true);
    expect(result.values["source.warnAboveMB"]).toBe(5);
    expect(result.values["source.downloadOnlyAboveMB"]).toBe(50);
    expect(result.sources["source.warnAboveMB"]).toBe("default");
    expect(result.issues).toEqual([
      {
        severity: "error",
        code: "invalid-value",
        key: "source.downloadOnlyAboveMB",
        message:
          "source.downloadOnlyAboveMB: 40 MB is lower than the warning limit (60 MB). Both limits use their defaults.",
      },
    ]);
    expect(result.declaredSourceLimits).toEqual({
      "source.warnAboveMB": 60,
      "source.downloadOnlyAboveMB": 40,
    });
  });

  test("equal Source mode limits are fine", () => {
    const result = evaluateSettingsText(
      '{ "source.warnAboveMB": 20, "source.downloadOnlyAboveMB": 20 }',
    );
    expect(result.issues).toEqual([]);
    expect(result.values["source.warnAboveMB"]).toBe(20);
  });
});
