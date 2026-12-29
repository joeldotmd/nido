import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  getIconRoleChain,
  ICON_ROLE_GROUPS,
  ICON_ROLE_IDS,
  ICON_ROLES,
  isIconRoleId,
  resolveIconRole,
  type IconRoleLayer,
  type IconRoleSource,
} from "./icon-roles";
import { ICON_ROLE_ID_PATTERN } from "../settings/settings-keys";

const groupIds: readonly string[] = ICON_ROLE_GROUPS.map((group) => group.id);

describe("icon role registry", () => {
  test.each([...ICON_ROLE_IDS])("%s is namespaced, described, searchable and grouped", (id) => {
    const role = ICON_ROLES[id];
    expect(id).toMatch(/^(ui|nido)(\.[a-z]+(-[a-z]+)*)+$/);
    expect(id).toMatch(ICON_ROLE_ID_PATTERN);
    expect(role.title.trim()).not.toBe("");
    expect(role.keywords.length).toBeGreaterThan(0);
    for (const keyword of role.keywords) expect(keyword.trim()).not.toBe("");
    expect(groupIds).toContain(role.group);
  });

  test("explains the folder fallback roles in a description", () => {
    expect(ICON_ROLES["nido.file"]).toMatchObject({
      description:
        "Only changes the icon for New file in menus. Files in lists use the file icon pack.",
    });
    expect(ICON_ROLES["nido.container.collapsed"]).toMatchObject({
      description:
        "Changes the icon for New folder in menus. Collapsed folders in lists also use this icon when the file icon pack has no folder icon.",
    });
    expect(ICON_ROLES["nido.container.expanded"]).toMatchObject({
      description: "Used when the file icon pack has no folder icon.",
    });
    expect(ICON_ROLES["nido.container.collapsed"].title).toBe("Folder, collapsed");
    expect(ICON_ROLES["nido.container.expanded"].title).toBe("Folder, expanded");
  });

  test("gives each save status its own cloud icon, with no active state", () => {
    expect(ICON_ROLES["ui.save.saved"]).toMatchObject({
      title: "Saved",
      default: { library: "hugeicons", name: "CloudCheckIcon" },
      hasActiveState: false,
    });
    expect(ICON_ROLES["ui.save.saving"]).toMatchObject({
      title: "Saving",
      default: { library: "hugeicons", name: "CloudUploadIcon" },
      hasActiveState: false,
    });
    expect(ICON_ROLES["ui.save.not-saved"]).toMatchObject({
      title: "Not saved",
      default: { library: "hugeicons", name: "CloudOffIcon" },
      hasActiveState: false,
    });
  });

  test("gives Copy link a chain link", () => {
    expect(ICON_ROLES["ui.action.copy-link"].default).toEqual({
      library: "hugeicons",
      name: "Link01Icon",
    });
  });

  test("isIconRoleId knows only registered roles", () => {
    expect(isIconRoleId("ui.search")).toBe(true);
    expect(isIconRoleId("ui.serach")).toBe(false);
    expect(isIconRoleId("toString")).toBe(false);
  });

  // The Web bundles this module, so it must stay plain data.
  test("imports nothing", () => {
    const source = readFileSync(new URL("./icon-roles.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\b|\bimport\s*\(|\brequire\s*\(/m);
  });
});

describe("getIconRoleChain", () => {
  test.each([...ICON_ROLE_IDS])("%s ends in artwork without a cycle", (role) => {
    const { chain, defaultSource } = getIconRoleChain(role);
    expect(new Set(chain).size).toBe(chain.length);
    expect(typeof defaultSource).toBe("object");
  });
});

describe("resolveIconRole", () => {
  const userCheck: IconRoleSource = { library: "lucide", name: "CircleDot" };
  const themeMenuCheck: IconRoleSource = { library: "hugeicons", name: "Copy01Icon" };
  const userMenuCheck: IconRoleSource = { library: "solar", name: "star" };

  test("falls back to the inherited default without layers", () => {
    expect(resolveIconRole("ui.menu.checked")).toEqual(ICON_ROLES["ui.state.checked"].default);
    expect(resolveIconRole("ui.navigation.projects")).toEqual(ICON_ROLES["nido.project"].default);
  });

  test("uses the most specific role a layer defines", () => {
    const theme: IconRoleLayer = { "ui.menu.checked": themeMenuCheck };
    expect(resolveIconRole("ui.menu.checked", [theme])).toEqual(themeMenuCheck);
    expect(resolveIconRole("ui.select.selected", [theme])).toEqual(
      ICON_ROLES["ui.state.checked"].default,
    );
  });

  test("lets a user override on a parent win over the theme's child icon", () => {
    const user: IconRoleLayer = { "ui.state.checked": userCheck };
    const theme: IconRoleLayer = { "ui.menu.checked": themeMenuCheck };
    expect(resolveIconRole("ui.menu.checked", [user, theme])).toEqual(userCheck);
    expect(resolveIconRole("ui.select.selected", [user, theme])).toEqual(userCheck);
  });

  test("lets a user override on the child win over their parent override", () => {
    const user: IconRoleLayer = { "ui.state.checked": userCheck, "ui.menu.checked": userMenuCheck };
    expect(resolveIconRole("ui.menu.checked", [user])).toEqual(userMenuCheck);
  });
});
