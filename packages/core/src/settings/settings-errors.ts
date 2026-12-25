export type SettingsErrorCode = "invalid-edit" | "settings-file-invalid" | "settings-conflict";

/** A refused settings change. Messages are shown to users and never contain absolute paths. */
export class SettingsError extends Error {
  readonly code: SettingsErrorCode;

  constructor(code: SettingsErrorCode, message: string) {
    super(message);
    this.name = "SettingsError";
    this.code = code;
  }
}
