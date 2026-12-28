import { z } from "zod";
import { CONTENTS_LAYOUT_VALUES, PROPERTY_LAYOUT_VALUES } from "./setting-choices.js";
import { isIconRoleId } from "../icons/icon-roles.js";
import { SettingsError } from "./settings-errors.js";
import { firstIssueMessage, unknownIconRoles } from "./settings-evaluate.js";
import {
  ICON_ROLE_ID_PATTERN,
  IconSourceSchema,
  isSettingKey,
  NidoSettingsSchema,
  SETTING_CLIENTS,
  settingSchema,
  UUIDV7_PATTERN,
  type SettingClient,
  type SettingKey,
  type SettingsIconSource,
} from "./settings-keys.js";

/** One `appearance.iconOverrides` entry to set, or to remove with `icon: null`. */
export type IconOverrideEdit = {
  theme: string;
  role: string;
  icon: SettingsIconSource | null;
};

/** One folder's own Contents mode layout to set, or to remove with `layout: null`. */
export type FolderLayoutEdit = {
  /** The folder's item ID, or the Nest's ID for its top folder. */
  id: string;
  layout: (typeof CONTENTS_LAYOUT_VALUES)[number] | null;
};

/** One page's own property layout to set, or to remove with `layout: null`. */
export type PropertyLayoutEdit = {
  /** The page's item ID. */
  id: string;
  layout: (typeof PROPERTY_LAYOUT_VALUES)[number] | null;
};

export type SettingsEdit = {
  set: Array<[SettingKey, unknown]>;
  unset: string[];
  iconOverride?: IconOverrideEdit;
  folderLayout?: FolderLayoutEdit;
  propertyLayout?: PropertyLayoutEdit;
  /** Saves the keys a client may set in this client's block. */
  client?: SettingClient;
};

export const ICON_OVERRIDES_KEY = "appearance.iconOverrides";
export const FOLDER_LAYOUTS_KEY = "contents.folderLayouts";
export const PROPERTY_LAYOUTS_KEY = "pages.ownPropertyLayouts";

const SettingsEditInputSchema = z.strictObject({
  set: z.record(z.string(), z.unknown()).optional(),
  unset: z.array(z.string().min(1)).optional(),
  iconOverride: z
    .strictObject({ theme: z.string().min(1), role: z.string(), icon: z.unknown() })
    .optional(),
  folderLayout: z
    .strictObject({ id: z.string(), layout: z.enum(CONTENTS_LAYOUT_VALUES).nullable() })
    .optional(),
  propertyLayout: z
    .strictObject({ id: z.string(), layout: z.enum(PROPERTY_LAYOUT_VALUES).nullable() })
    .optional(),
  client: z.enum(SETTING_CLIENTS).optional(),
});

/** Checks an edit request before any file is touched. Throws `SettingsError("invalid-edit")`. */
export function validateSettingsEdit(input: unknown): SettingsEdit {
  const parsed = SettingsEditInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new SettingsError(
      "invalid-edit",
      'Send {"set": {"<key>": <value>}}, {"unset": ["<key>"]}, {"iconOverride": {"theme": "<theme>", "role": "<role>", "icon": <icon or null>}}, {"folderLayout": {"id": "<folder or Nest ID>", "layout": "grid", "list" or null}} and/or {"propertyLayout": {"id": "<page ID>", "layout": "full", "compact", "minimized", "hidden" or null}}, with an optional "client": "web" or "cli".',
    );
  }

  const set: Array<[SettingKey, unknown]> = [];
  const entries: Array<[string, unknown]> = Object.entries(parsed.data.set ?? {});
  for (const [key, value] of entries) {
    if (!isSettingKey(key)) {
      throw new SettingsError(
        "invalid-edit",
        `Unknown setting "${key}". Run \`nido settings list\` to see the settings.`,
      );
    }
    if (value === undefined) {
      throw new SettingsError("invalid-edit", `${key}: a value is required.`);
    }
    const result = settingSchema(key).safeParse(value);
    if (!result.success) {
      throw new SettingsError("invalid-edit", `${key}: ${firstIssueMessage(result.error)}.`);
    }
    if (key === "appearance.iconOverrides") {
      const unknown = unknownIconRoles(NidoSettingsSchema.shape[key].parse(value))[0];
      if (unknown) {
        throw new SettingsError(
          "invalid-edit",
          `Unknown icon role "${unknown.role}" in appearance.iconOverrides.${unknown.theme}. Run \`nido settings schema\` to see the roles.`,
        );
      }
    }
    // The schema's own reading, such as an old Folders part dropped from pages.sortOrder.
    set.push([key, result.data]);
  }

  const unset = [...new Set(parsed.data.unset ?? [])];
  const inBoth = set.find(([key]) => unset.includes(key));
  if (inBoth) {
    throw new SettingsError("invalid-edit", `"${inBoth[0]}" is in both set and unset.`);
  }
  const iconOverride =
    parsed.data.iconOverride && validateIconOverrideEdit(parsed.data.iconOverride);
  if (
    iconOverride &&
    (set.some(([key]) => key === ICON_OVERRIDES_KEY) || unset.includes(ICON_OVERRIDES_KEY))
  ) {
    throw new SettingsError(
      "invalid-edit",
      `Send either iconOverride or ${ICON_OVERRIDES_KEY} in set or unset, not both.`,
    );
  }
  const { folderLayout } = parsed.data;
  if (folderLayout && !UUIDV7_PATTERN.test(folderLayout.id)) {
    throw new SettingsError(
      "invalid-edit",
      `folderLayout.id: "${folderLayout.id}" isn't a folder or Nest ID.`,
    );
  }
  if (
    folderLayout &&
    (set.some(([key]) => key === FOLDER_LAYOUTS_KEY) || unset.includes(FOLDER_LAYOUTS_KEY))
  ) {
    throw new SettingsError(
      "invalid-edit",
      `Send either folderLayout or ${FOLDER_LAYOUTS_KEY} in set or unset, not both.`,
    );
  }
  const { propertyLayout } = parsed.data;
  if (propertyLayout && !UUIDV7_PATTERN.test(propertyLayout.id)) {
    throw new SettingsError(
      "invalid-edit",
      `propertyLayout.id: "${propertyLayout.id}" isn't a page ID.`,
    );
  }
  if (
    propertyLayout &&
    (set.some(([key]) => key === PROPERTY_LAYOUTS_KEY) || unset.includes(PROPERTY_LAYOUTS_KEY))
  ) {
    throw new SettingsError(
      "invalid-edit",
      `Send either propertyLayout or ${PROPERTY_LAYOUTS_KEY} in set or unset, not both.`,
    );
  }
  const single = iconOverride ?? folderLayout ?? propertyLayout;
  if (set.length === 0 && unset.length === 0 && !single) {
    throw new SettingsError("invalid-edit", "Nothing to change.");
  }
  const { client } = parsed.data;
  const edit: SettingsEdit = { set, unset };
  if (iconOverride) edit.iconOverride = iconOverride;
  if (folderLayout) edit.folderLayout = folderLayout;
  if (propertyLayout) edit.propertyLayout = propertyLayout;
  if (client) edit.client = client;
  return edit;
}

/**
 * Require registered roles for new icons. Allow removal by valid ID so obsolete overrides can
 * still be cleared.
 */
function validateIconOverrideEdit(input: {
  theme: string;
  role: string;
  icon: unknown;
}): IconOverrideEdit {
  const { theme, role } = input;
  if (input.icon === null) {
    if (!ICON_ROLE_ID_PATTERN.test(role)) {
      throw new SettingsError("invalid-edit", `"${role}" isn't an icon role ID.`);
    }
    return { theme, role, icon: null };
  }
  if (!isIconRoleId(role)) {
    throw new SettingsError(
      "invalid-edit",
      `Unknown icon role "${role}". Run \`nido settings schema\` to see the roles.`,
    );
  }
  const icon = IconSourceSchema.safeParse(input.icon);
  if (!icon.success) {
    throw new SettingsError("invalid-edit", `iconOverride.icon: ${firstIssueMessage(icon.error)}.`);
  }
  return { theme, role, icon: icon.data };
}
