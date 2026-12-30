import type { SettingsStreamState } from "./settings-stream";

/**
 * A live stream without its first snapshot still counts as connecting. `problem` is the first issue
 * of a settings.json that can't be used; `error` is the first error of a usable one.
 */
export type SettingsStatus =
  | { kind: "connecting" }
  | { kind: "offline" }
  | { kind: "broken-file"; problem: string | undefined }
  | { kind: "fine"; error: string | undefined };

/**
 * Why saving is blocked. `brokenFile` is true when settings.json itself can't be used. `reason` is
 * null while connecting, which is too short to explain.
 */
export type SettingsSaveBlock = { reason: string | null; brokenFile: boolean };

export function settingsStatus({
  connection,
  snapshot,
}: Pick<SettingsStreamState, "connection" | "snapshot">): SettingsStatus {
  if (connection === "offline") return { kind: "offline" };
  if (connection === "connecting" || !snapshot) return { kind: "connecting" };
  const firstError = snapshot.issues.find((issue) => issue.severity === "error");
  if (snapshot.status === "invalid") {
    return { kind: "broken-file", problem: (firstError ?? snapshot.issues[0])?.message };
  }
  return { kind: "fine", error: firstError?.message };
}

/** The status in words, or null when there's nothing to say, as while connecting. */
export function settingsStatusMessage(status: SettingsStatus): string | null {
  switch (status.kind) {
    case "connecting":
      return null;
    case "offline":
      return "The server couldn’t be reached.";
    case "broken-file": {
      // Core's issue messages end with a period and never name the Home's path.
      if (!status.problem) {
        return "Run `nido settings validate` to see what to fix in `settings.json`.";
      }
      return `Fix settings.json first: ${status.problem.replace(/\.$/, "")}. Run \`nido settings validate\` to check it.`;
    }
    case "fine":
      return status.error ? `settings.json: ${status.error}` : null;
  }
}

/**
 * Why saving from the Settings window can't work right now, or null when it can: only while the
 * stream is live with a snapshot and settings.json can be used.
 */
export function settingsSaveBlock(
  state: Pick<SettingsStreamState, "connection" | "snapshot">,
): SettingsSaveBlock | null {
  const status = settingsStatus(state);
  if (status.kind === "fine") return null;
  return { reason: settingsStatusMessage(status), brokenFile: status.kind === "broken-file" };
}
