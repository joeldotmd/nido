import { describe, expect, test } from "bun:test";
import { validateSettingsEdit } from "./settings-edits.js";
import { SettingsError } from "./settings-errors.js";

function editError(input: unknown): string {
  try {
    validateSettingsEdit(input);
  } catch (error) {
    if (error instanceof SettingsError && error.code === "invalid-edit") return error.message;
    throw error;
  }
  throw new Error("expected the edit to be refused");
}

describe("validateSettingsEdit", () => {
  test("accepts set and unset and removes repeated unset keys", () => {
    expect(
      validateSettingsEdit({
        set: { "appearance.theme": "nido-dark" },
        unset: ["appearance.iconOverrides", "appearance.iconOverrides"],
      }),
    ).toEqual({ set: [["appearance.theme", "nido-dark"]], unset: ["appearance.iconOverrides"] });
  });

  test("drops an older Folders part from pages.sortOrder, and refuses a wrong one", () => {
    expect(
      validateSettingsEdit({
        set: { "pages.sortOrder": { by: "name", direction: "descending", folders: "first" } },
      }),
    ).toEqual({ set: [["pages.sortOrder", { by: "name", direction: "descending" }]], unset: [] });
    expect(
      editError({ set: { "pages.sortOrder": { by: "name", direction: "up", folders: "first" } } }),
    ).toStartWith("pages.sortOrder:");
  });

  test("refuses edits that would write something Nido can't use", () => {
    expect(editError({ set: { "appearance.theme": "dark" } })).toStartWith("appearance.theme:");
    expect(editError({ set: { "appearance.themes": "nido-dark" } })).toContain("Unknown setting");
    expect(editError({ set: { "appearance.theme": undefined } })).toContain("a value is required");
    expect(
      editError({ set: { "appearance.theme": "nido-dark" }, unset: ["appearance.theme"] }),
    ).toContain("in both set and unset");
    expect(
      editError({
        set: {
          "appearance.iconOverrides": {
            "nido-default": { "ui.serach": { library: "lucide", name: "search" } },
          },
        },
      }),
    ).toStartWith('Unknown icon role "ui.serach" in appearance.iconOverrides.nido-default.');
    expect(editError({})).toBe("Nothing to change.");
    expect(editError({ set: {}, unset: [] })).toBe("Nothing to change.");
    expect(editError({ theme: "nido-dark" })).toStartWith("Send ");
    expect(editError(null)).toStartWith("Send ");
  });

  test("checks one folder's layout: a folder or Nest ID, and grid, list or null", () => {
    const id = "01900000-0000-7000-8000-000000000001";
    expect(validateSettingsEdit({ folderLayout: { id, layout: "list" } })).toEqual({
      set: [],
      unset: [],
      folderLayout: { id, layout: "list" },
    });
    expect(validateSettingsEdit({ folderLayout: { id, layout: null } }).folderLayout).toEqual({
      id,
      layout: null,
    });
    expect(editError({ folderLayout: { id: "resources", layout: "list" } })).toBe(
      'folderLayout.id: "resources" isn\'t a folder or Nest ID.',
    );
    expect(editError({ folderLayout: { id, layout: "table" } })).toStartWith("Send ");
    expect(
      editError({ folderLayout: { id, layout: "list" }, unset: ["contents.folderLayouts"] }),
    ).toBe("Send either folderLayout or contents.folderLayouts in set or unset, not both.");
  });

  test("checks one page's property layout: its ID, and one of the layouts or null", () => {
    const id = "01900000-0000-7000-8000-000000000001";
    expect(validateSettingsEdit({ propertyLayout: { id, layout: "compact" } })).toEqual({
      set: [],
      unset: [],
      propertyLayout: { id, layout: "compact" },
    });
    expect(validateSettingsEdit({ propertyLayout: { id, layout: null } }).propertyLayout).toEqual({
      id,
      layout: null,
    });
    expect(editError({ propertyLayout: { id: "tasks", layout: "full" } })).toBe(
      'propertyLayout.id: "tasks" isn\'t a page ID.',
    );
    expect(editError({ propertyLayout: { id, layout: "grid" } })).toStartWith("Send ");
    expect(
      editError({
        propertyLayout: { id, layout: "full" },
        set: { "pages.ownPropertyLayouts": {} },
      }),
    ).toBe("Send either propertyLayout or pages.ownPropertyLayouts in set or unset, not both.");
  });

  test("checks one icon override: a known role to set, any role ID to remove", () => {
    const house = { library: "lucide", name: "Home" } as const;
    expect(
      validateSettingsEdit({
        iconOverride: { theme: "nido-default", role: "ui.home", icon: house },
      }),
    ).toEqual({
      set: [],
      unset: [],
      iconOverride: { theme: "nido-default", role: "ui.home", icon: house },
    });
    expect(
      validateSettingsEdit({ iconOverride: { theme: "nido-default", role: "ui.gone", icon: null } })
        .iconOverride,
    ).toEqual({ theme: "nido-default", role: "ui.gone", icon: null });
    expect(
      editError({ iconOverride: { theme: "nido-default", role: "ui.nope", icon: house } }),
    ).toBe('Unknown icon role "ui.nope". Run `nido settings schema` to see the roles.');
    expect(editError({ iconOverride: { theme: "nido-default", role: "Home", icon: null } })).toBe(
      '"Home" isn\'t an icon role ID.',
    );
    expect(
      editError({
        iconOverride: { theme: "nido-default", role: "ui.home", icon: { library: "x", name: "y" } },
      }),
    ).toStartWith("iconOverride.icon:");
    expect(editError({ iconOverride: { theme: "", role: "ui.home", icon: null } })).toStartWith(
      "Send ",
    );
    for (const other of [
      { set: { "appearance.iconOverrides": {} } },
      { unset: ["appearance.iconOverrides"] },
    ]) {
      expect(
        editError({
          ...other,
          iconOverride: { theme: "nido-default", role: "ui.home", icon: null },
        }),
      ).toBe("Send either iconOverride or appearance.iconOverrides in set or unset, not both.");
    }
  });

  test("unset accepts unknown keys so stale entries can be removed", () => {
    expect(validateSettingsEdit({ unset: ["appearance.old"] }).unset).toEqual(["appearance.old"]);
  });
});
