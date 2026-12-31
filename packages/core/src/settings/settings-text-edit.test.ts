import { describe, expect, test } from "bun:test";
import { SettingsError } from "./settings-errors.js";
import { applySettingsEdits } from "./settings-text-edit.js";

describe("applySettingsEdits", () => {
  test("keeps comments, key order and indentation", () => {
    const text = `{
    // my theme
    "appearance.theme": "nido-light",
    "appearance.fileIconTheme": "modern-file-icons"
}
`;
    expect(applySettingsEdits(text, { set: [["appearance.theme", "nido-dark"]], unset: [] }))
      .toBe(`{
    // my theme
    "appearance.theme": "nido-dark",
    "appearance.fileIconTheme": "modern-file-icons"
}
`);
  });

  test("removes keys and keeps unknown ones", () => {
    const text = '{\n  "appearance.theme": "nido-dark",\n  "editor.font": "mono"\n}\n';
    expect(applySettingsEdits(text, { set: [], unset: ["appearance.theme"] })).toBe(
      '{\n  "editor.font": "mono"\n}\n',
    );
  });

  test("removes activityBar.order only when setting or unsetting layout.views", () => {
    const text = '{\n  "activityBar.order": ["pages"],\n  "explorer.reveal": true\n}\n';
    const views = { left: ["pages"], right: ["details"] };
    const saved = applySettingsEdits(text, { set: [["layout.views", views]], unset: [] });
    expect(JSON.parse(saved)).toEqual({ "explorer.reveal": true, "layout.views": views });
    const restored = applySettingsEdits(text, { set: [], unset: ["layout.views"] });
    expect(JSON.parse(restored)).toEqual({ "explorer.reveal": true });
    // Unrelated edits preserve the old order.
    const other = applySettingsEdits(text, { set: [["appearance.size", "compact"]], unset: [] });
    expect(JSON.parse(other)).toMatchObject({ "activityBar.order": ["pages"] });
  });

  test("starts an empty file with two-space JSON and a final newline", () => {
    expect(applySettingsEdits("", { set: [["appearance.theme", "nido-dark"]], unset: [] })).toBe(
      '{\n  "appearance.theme": "nido-dark"\n}\n',
    );
    expect(applySettingsEdits("", { set: [], unset: ["appearance.theme"] })).toBe("");
  });

  describe("with a client", () => {
    test("saves the keys a client may set in its block, and the rest shared", () => {
      const text = '{\n  // mine\n  "files.hideDotfiles": true\n}\n';
      expect(
        applySettingsEdits(text, {
          set: [
            ["files.hideDotfiles", false],
            ["appearance.theme", "nido-dark"],
          ],
          unset: [],
          client: "web",
        }),
      ).toBe(
        '{\n  // mine\n  "files.hideDotfiles": true,\n  "[web]": {\n    "files.hideDotfiles": false\n  },\n  "appearance.theme": "nido-dark"\n}\n',
      );
    });

    test("removes the block with its last key, and leaves the shared value", () => {
      const text =
        '{\n  "files.hide": [],\n  "[cli]": {\n    "files.hide": ["*.log"],\n    "files.hideDotfiles": false\n  }\n}\n';
      const once = applySettingsEdits(text, { set: [], unset: ["files.hide"], client: "cli" });
      expect(once).toBe(
        '{\n  "files.hide": [],\n  "[cli]": {\n    "files.hideDotfiles": false\n  }\n}\n',
      );
      expect(
        applySettingsEdits(once, { set: [], unset: ["files.hideDotfiles"], client: "cli" }),
      ).toBe('{\n  "files.hide": []\n}\n');
    });

    test("refuses a hand-written block that isn't an object", () => {
      expect(() =>
        applySettingsEdits('{ "[cli]": true }', {
          set: [["files.hideDotfiles", false]],
          unset: [],
          client: "cli",
        }),
      ).toThrow(SettingsError);
    });
  });

  describe("one folder's layout", () => {
    const a = "01900000-0000-7000-8000-00000000000a";
    const b = "01900000-0000-7000-8000-00000000000b";
    const layoutEdit = (id: string, layout: "grid" | "list" | null) => ({
      set: [],
      unset: [],
      folderLayout: { id, layout },
    });

    test("adds or changes one entry and keeps the others as written", () => {
      expect(applySettingsEdits("", layoutEdit(a, "list"))).toBe(
        `{\n  "contents.folderLayouts": {\n    "${a}": "list"\n  }\n}\n`,
      );
      const text = `{\n  // mine\n  "contents.folderLayouts": { "${a}": "list" }\n}\n`;
      expect(applySettingsEdits(text, layoutEdit(a, "grid"))).toBe(
        `{\n  // mine\n  "contents.folderLayouts": { "${a}": "grid" }\n}\n`,
      );
      expect(
        JSON.parse(applySettingsEdits(text.replace("// mine\n", ""), layoutEdit(b, "grid"))),
      ).toEqual({ "contents.folderLayouts": { [a]: "list", [b]: "grid" } });
    });

    test("removes one entry, and the key with its last entry", () => {
      const two = JSON.stringify(
        { "contents.layout": "list", "contents.folderLayouts": { [a]: "list", [b]: "grid" } },
        null,
        2,
      );
      const one = applySettingsEdits(two, layoutEdit(a, null));
      expect(JSON.parse(one)).toEqual({
        "contents.layout": "list",
        "contents.folderLayouts": { [b]: "grid" },
      });
      expect(JSON.parse(applySettingsEdits(one, layoutEdit(b, null)))).toEqual({
        "contents.layout": "list",
      });
      expect(applySettingsEdits(one, layoutEdit(a, null))).toBe(one);
    });

    test("refuses to edit under a hand-written value that isn't an object", () => {
      expect(() =>
        applySettingsEdits('{ "contents.folderLayouts": "list" }', layoutEdit(a, "list")),
      ).toThrow(SettingsError);
    });
  });

  test("changes one page's property layout, beside a folder's", () => {
    const a = "01900000-0000-7000-8000-00000000000a";
    const b = "01900000-0000-7000-8000-00000000000b";
    const text = `{\n  // mine\n  "pages.ownPropertyLayouts": { "${a}": "full" }\n}\n`;
    const edit = (id: string, layout: "hidden" | null) =>
      applySettingsEdits(text, { set: [], unset: [], propertyLayout: { id, layout } });
    expect(edit(a, "hidden")).toBe(text.replace("full", "hidden"));
    expect(JSON.parse(edit(b, "hidden").replace("// mine\n", ""))).toEqual({
      "pages.ownPropertyLayouts": { [a]: "full", [b]: "hidden" },
    });
    expect(edit(a, null)).not.toContain("ownPropertyLayouts");
    expect(() =>
      applySettingsEdits('{ "pages.ownPropertyLayouts": "full" }', {
        set: [],
        unset: [],
        propertyLayout: { id: a, layout: "full" },
      }),
    ).toThrow(SettingsError);
  });

  describe("one icon override", () => {
    const house = { library: "lucide", name: "House" } as const;
    const iconEdit = (role: string, icon: typeof house | null, theme = "nido-default") => ({
      set: [],
      unset: [],
      iconOverride: { theme, role, icon },
    });

    test("sets one entry and keeps comments, hand edits, unknown roles and other themes", () => {
      const text = `{
  "appearance.iconOverrides": {
    // picked by hand
    "nido-default": {
      "ui.search": { "library": "solar", "name": "magnifer", "active": "bold" },
      "ui.serach": { "library": "lucide", "name": "Search" }
    },
    "other-theme": { "ui.home": { "library": "hugeicons", "name": "Home01Icon" } }
  }
}
`;
      expect(applySettingsEdits(text, iconEdit("ui.home", house))).toBe(`{
  "appearance.iconOverrides": {
    // picked by hand
    "nido-default": {
      "ui.search": { "library": "solar", "name": "magnifer", "active": "bold" },
      "ui.serach": { "library": "lucide", "name": "Search" },
      "ui.home": {
        "library": "lucide",
        "name": "House"
      }
    },
    "other-theme": { "ui.home": { "library": "hugeicons", "name": "Home01Icon" } }
  }
}
`);
    });

    test("creates the key and the theme when they're missing", () => {
      expect(applySettingsEdits("", iconEdit("ui.home", house))).toBe(
        '{\n  "appearance.iconOverrides": {\n    "nido-default": {\n      "ui.home": {\n        "library": "lucide",\n        "name": "House"\n      }\n    }\n  }\n}\n',
      );
      expect(
        applySettingsEdits('{\n  "appearance.theme": "nido-dark"\n}\n', iconEdit("ui.home", house)),
      ).toContain('"appearance.theme": "nido-dark",\n  "appearance.iconOverrides": {');
    });

    test("removes the theme with its last entry, and the key with its last theme", () => {
      const two = JSON.stringify(
        {
          "appearance.theme": "nido-dark",
          "appearance.iconOverrides": {
            "nido-default": { "ui.home": house, "ui.search": house },
            "other-theme": { "ui.home": house },
          },
        },
        null,
        2,
      );
      const one = applySettingsEdits(two, iconEdit("ui.search", null));
      expect(JSON.parse(one)["appearance.iconOverrides"]).toEqual({
        "nido-default": { "ui.home": house },
        "other-theme": { "ui.home": house },
      });
      const otherOnly = applySettingsEdits(one, iconEdit("ui.home", null));
      expect(JSON.parse(otherOnly)["appearance.iconOverrides"]).toEqual({
        "other-theme": { "ui.home": house },
      });
      expect(
        JSON.parse(applySettingsEdits(otherOnly, iconEdit("ui.home", null, "other-theme"))),
      ).toEqual({ "appearance.theme": "nido-dark" });
    });

    test("removing one entry leaves its hand-written siblings as they are", () => {
      const text = `{
  "appearance.iconOverrides": {
    "other-theme": { "ui.home": { "library": "lucide", "name": "House" } },
    "nido-default": {
      "ui.search": { "library": "lucide", "name": "Search" },
      "ui.home": { "library": "lucide", "name": "House" }
    }
  }
}
`;
      expect(applySettingsEdits(text, iconEdit("ui.search", null))).toBe(`{
  "appearance.iconOverrides": {
    "other-theme": { "ui.home": { "library": "lucide", "name": "House" } },
    "nido-default": {
      "ui.home": { "library": "lucide", "name": "House" }
    }
  }
}
`);
      const crlf =
        '{\r\n\t"x": 1,\r\n\t"appearance.iconOverrides": { "nido-default": { "ui.home": { "library": "lucide", "name": "House" } } }\r\n}\r\n';
      expect(applySettingsEdits(crlf, iconEdit("ui.home", null))).toBe('{\r\n\t"x": 1\r\n}\r\n');
    });

    test("removing an entry that isn't there changes nothing", () => {
      const text = '{\n  // mine\n  "appearance.iconOverrides": { "nido-default": {} }\n}\n';
      expect(applySettingsEdits(text, iconEdit("ui.home", null))).toBe(text);
      expect(applySettingsEdits("", iconEdit("ui.home", null))).toBe("");
    });

    test("refuses to edit under a hand-written value that isn't an object", () => {
      for (const text of [
        '{ "appearance.iconOverrides": "lucide" }',
        '{ "appearance.iconOverrides": { "nido-default": [] } }',
      ]) {
        let refused: unknown;
        try {
          applySettingsEdits(text, iconEdit("ui.home", house));
        } catch (error) {
          refused = error;
        }
        expect(refused).toBeInstanceOf(SettingsError);
        expect(refused).toMatchObject({ code: "settings-file-invalid" });
      }
    });

    test("keeps CRLF line endings and tabs", () => {
      const text = '{\r\n\t"appearance.iconOverrides": {\r\n\t\t"nido-default": {}\r\n\t}\r\n}\r\n';
      expect(applySettingsEdits(text, iconEdit("ui.home", house))).toBe(
        '{\r\n\t"appearance.iconOverrides": {\r\n\t\t"nido-default": {\r\n\t\t\t"ui.home": {\r\n\t\t\t\t"library": "lucide",\r\n\t\t\t\t"name": "House"\r\n\t\t\t}\r\n\t\t}\r\n\t}\r\n}\r\n',
      );
    });
  });

  test("keeps CRLF line endings, tabs and a byte order mark", () => {
    const text = '\uFEFF{\r\n\t"appearance.theme": "nido-light"\r\n}\r\n';
    expect(
      applySettingsEdits(text, {
        set: [["appearance.fileIconTheme", "modern-file-icons"]],
        unset: [],
      }),
    ).toBe(
      '\uFEFF{\r\n\t"appearance.theme": "nido-light",\r\n\t"appearance.fileIconTheme": "modern-file-icons"\r\n}\r\n',
    );
  });
});
