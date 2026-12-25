import {
  createSettingsJsonSchema,
  isSettingKey,
  isSimpleSettingKey,
  readSettings,
  requireHomePath,
  SETTING_CHOICES,
  SETTING_KEYS,
  settingDescription,
  settingsFilePath,
  updateSettings,
  type SettingKey,
  type SettingsIssue,
  type SettingsSnapshot,
} from "@nido/core";
import { danger, secondary, success, warning } from "../ui/style.js";

/** Every `nido settings` action and the arguments it takes; usage and checks come from here. */
const SETTINGS_ACTIONS = [
  { name: "list", arguments: [] },
  { name: "get", arguments: ["<key>"] },
  { name: "set", arguments: ["<key>", "<value>"] },
  { name: "unset", arguments: ["<key>"] },
  { name: "validate", arguments: [] },
  { name: "path", arguments: [] },
  { name: "schema", arguments: [] },
] as const;
export type SettingsAction = (typeof SETTINGS_ACTIONS)[number]["name"];
export const SETTINGS_ACTION_NAMES: readonly SettingsAction[] = SETTINGS_ACTIONS.map(
  ({ name }) => name,
);

/** `nido settings <list|get|…> [...args]`, or one action's usage such as `nido settings get <key>`. */
export function settingsUsage(action?: SettingsAction): string {
  const entry = SETTINGS_ACTIONS.find((candidate) => candidate.name === action);
  if (!entry) {
    return `nido settings <${SETTINGS_ACTIONS.map(({ name }) => name).join("|")}> [...args]`;
  }
  return ["nido settings", entry.name, ...entry.arguments].join(" ");
}

function argumentCount(action: SettingsAction): number {
  return SETTINGS_ACTIONS.find(({ name }) => name === action)?.arguments.length ?? 0;
}

/** The CLI reads and saves its own values: its `"[cli]"` block first, then the shared ones. */
const CLI_CLIENT = { client: "cli" } as const;

export type SettingsCommandDeps = {
  env: Readonly<Record<string, string | undefined>>;
  print(line: string): void;
  printError(line: string): void;
  setExitCode(code: number): void;
};

/** Values are read as JSON first (`true`, `{"a":1}`, `"text"`), then as a plain string. */
export function parseCliValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function formatIssue(issue: SettingsIssue): string {
  return issue.severity === "error" ? danger(issue.message) : warning(issue.message);
}

/** True when settings.json exists but has errors, so some settings fall back to their defaults. */
function hasErrors(snapshot: SettingsSnapshot): boolean {
  return (
    snapshot.status === "invalid" || snapshot.issues.some((issue) => issue.severity === "error")
  );
}

function requireSettingKey(key: string): asserts key is SettingKey {
  if (!isSettingKey(key)) {
    throw new Error(`Unknown setting "${key}". Run \`nido settings list\` to see the settings.`);
  }
}

async function runAction(
  action: SettingsAction,
  args: string[],
  deps: SettingsCommandDeps,
): Promise<void> {
  if (action === "schema") {
    deps.print(JSON.stringify(createSettingsJsonSchema(), null, 2));
    return;
  }
  const homePath = await requireHomePath({ env: deps.env });

  if (action === "path") {
    deps.print(settingsFilePath(homePath));
    return;
  }

  if (action === "list") {
    const snapshot = await readSettings(homePath, CLI_CLIENT);
    // The values still print, since they're what Nido uses, but the exit code says they aren't
    // all the user's.
    if (hasErrors(snapshot)) {
      deps.printError(
        danger(
          "settings.json has errors, so settings marked (default) use their defaults until it's fixed. Run `nido settings validate` to see them.",
        ),
      );
      deps.setExitCode(1);
    }
    const width = Math.max(...SETTING_KEYS.map((key) => key.length));
    for (const key of SETTING_KEYS) {
      const value = JSON.stringify(snapshot.values[key]);
      deps.print(`${key.padEnd(width)}  ${value}  ${secondary(`(${snapshot.sources[key]})`)}`);
      deps.print(secondary(`${" ".repeat(width)}  ${settingDescription(key)}`));
      if (isSimpleSettingKey(key)) {
        const names = SETTING_CHOICES[key].map(({ value, label }) => `${label} (${value})`);
        deps.print(secondary(`${" ".repeat(width)}  Choices: ${names.join(", ")}`));
      }
    }
    for (const issue of snapshot.issues) deps.printError(formatIssue(issue));
    return;
  }

  if (action === "get") {
    const [key = ""] = args;
    requireSettingKey(key);
    const snapshot = await readSettings(homePath, CLI_CLIENT);
    // A default that stands in for a broken file isn't the user's setting, so it never goes to
    // stdout, where scripts and agents would take it as one.
    if (hasErrors(snapshot) && snapshot.sources[key] === "default") {
      const value = snapshot.values[key];
      const shown = typeof value === "string" ? value : JSON.stringify(value);
      deps.printError(
        danger(
          `settings.json has errors, so Nido is using the default \`${shown}\` until it's fixed. Run \`nido settings validate\` to see them.`,
        ),
      );
      for (const issue of snapshot.issues) deps.printError(formatIssue(issue));
      deps.setExitCode(1);
      return;
    }
    deps.print(JSON.stringify(snapshot.values[key], null, 2));
    return;
  }

  if (action === "set") {
    const [key = "", raw = ""] = args;
    const value = parseCliValue(raw);
    await updateSettings(homePath, { set: { [key]: value }, ...CLI_CLIENT });
    deps.print(success(`Set ${key} to ${JSON.stringify(value)}.`));
    return;
  }

  if (action === "unset") {
    const [key = ""] = args;
    const snapshot = await updateSettings(homePath, { unset: [key], ...CLI_CLIENT });
    // The value left may be the default or one still in settings.json.
    const fallback = isSettingKey(key)
      ? secondary(
          ` It now uses ${snapshot.sources[key] === "default" ? "the default, " : ""}${JSON.stringify(snapshot.values[key])}.`,
        )
      : "";
    deps.print(`${success(`Removed ${key}.`)}${fallback}`);
    return;
  }

  const snapshot = await readSettings(homePath);
  const failed = hasErrors(snapshot);
  if (snapshot.status === "missing") {
    deps.print(secondary("No settings.json yet; every setting uses its default."));
  } else if (failed) {
    deps.printError(danger("settings.json has errors."));
  } else {
    deps.print(success("settings.json is valid."));
  }
  for (const issue of snapshot.issues) deps.printError(formatIssue(issue));
  if (failed) deps.setExitCode(1);
}

/** Runs `nido settings <action> [...args]`. Every failure is printed and sets exit code 1. */
export async function runSettingsCommand(
  action: SettingsAction,
  args: string[],
  deps: SettingsCommandDeps,
): Promise<void> {
  try {
    if (args.length !== argumentCount(action))
      throw new Error(`Usage: \`${settingsUsage(action)}\``);
    await runAction(action, args, deps);
  } catch (error) {
    deps.printError(danger(error instanceof Error ? error.message : String(error)));
    deps.setExitCode(1);
  }
}
