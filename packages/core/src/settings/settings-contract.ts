// The Web typechecks this source even for type-only imports. Keep Node and server dependencies out
// of the entire import tree.
import type { NidoSettings, SettingClient, SettingKey } from "./settings-keys.js";

export type {
  ClientOverridableKey,
  ColorThemeChoice,
  FileIconThemeId,
  InterfaceIconThemeId,
  NidoSettings,
  SettingClient,
  SettingKey,
  SettingsIconSource,
  SizeId,
  StyleTemplateId,
  ThemeId,
} from "./settings-keys.js";

/** `invalid` means the file can't be used at all; per-key problems are issues on an `ok` file. */
export type SettingsStatus = "missing" | "ok" | "invalid";

export type SettingsIssueCode =
  | "syntax-error"
  | "not-an-object"
  | "invalid-value"
  | "unknown-key"
  | "unknown-icon-role"
  | "unknown-client"
  | "not-client-overridable"
  | "invalid-pattern"
  | "symlink"
  | "not-a-file"
  | "unreadable";

export type SettingsIssue = {
  severity: "error" | "warning";
  code: SettingsIssueCode;
  key?: string;
  line?: number;
  column?: number;
  message: string;
};

/** `client` means the value comes from the snapshot's client block, such as `"[cli]"`. */
export type SettingSource = "default" | "file" | "client";

export type SettingsSnapshot = {
  status: SettingsStatus;
  /** sha256 of the file's text; null when there is no readable file. */
  revision: string | null;
  /** The client the values are resolved for; null gives the shared values. */
  client: SettingClient | null;
  /** Every known key, resolved. */
  values: NidoSettings;
  sources: Record<SettingKey, SettingSource>;
  issues: SettingsIssue[];
};
