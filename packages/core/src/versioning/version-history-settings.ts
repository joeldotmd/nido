import { z } from "zod";
import { isGitPath } from "../filesystem/nest-exclusions.js";
import { hidePatternProblem } from "../settings/setting-choices.js";

const DEFAULT_SIZE_LIMIT_MB = 50;

/** A pattern that matches a folder also leaves out everything inside it. */
export const DEFAULT_EXCLUDE_PATTERNS: readonly string[] = [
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
];

/** The value of `mode` for a Nest whose versions Nido saves. Use `isHistoryOn` to compare it. */
export const HISTORY_ON_MODE = "nido";
export const HISTORY_OFF_MODE = "off";

const ModeSchema = z.enum([HISTORY_ON_MODE, "own-git", HISTORY_OFF_MODE]);
const BrainFolderSchema = z.enum(["profile", "memory"]);
const RepositoryChoiceSchema = z.enum(["save-files", "own-git"]);

export type VersionHistoryMode = z.infer<typeof ModeSchema>;
/** The folders in `.nido/brain/` that a version can contain. */
export type BrainFolder = z.infer<typeof BrainFolderSchema>;
/** `save-files` also saves the repository's files. `own-git` leaves them to its own Git. */
export type RepositoryChoice = z.infer<typeof RepositoryChoiceSchema>;

/** A Nest's `versionHistory` settings with the defaults filled in. */
export type VersionHistorySettings = {
  /** Nothing is saved while the mode is unset (null). */
  mode: VersionHistoryMode | null;
  saveDelayMinutes: number;
  /** Never shorter than `saveDelayMinutes`. */
  maximumDelayMinutes: number;
  /** Null means no limit. */
  sizeLimitBytes: number | null;
  excludePatterns: readonly string[];
  excludeGitIgnored: boolean;
  /**
   * Device-only folders must match their Nest paths exactly, including case.
   * Saved AI memory stays on this device even when the list is empty.
   */
  deviceOnlyFolders: readonly string[];
  brainFolders: readonly BrainFolder[];
  /** By the repository's Nest path. A repository that isn't here is left to its own Git. */
  repositories: ReadonlyMap<string, RepositoryChoice>;
  warningLimitGB: number;
};

export function defaultVersionHistorySettings(): VersionHistorySettings {
  return {
    mode: null,
    saveDelayMinutes: 2,
    maximumDelayMinutes: 10,
    sizeLimitBytes: megabytes(DEFAULT_SIZE_LIMIT_MB),
    excludePatterns: DEFAULT_EXCLUDE_PATTERNS,
    excludeGitIgnored: true,
    deviceOnlyFolders: [],
    brainFolders: ["profile", "memory"],
    repositories: new Map(),
    warningLimitGB: 5,
  };
}

/** Whether Nido saves versions of a Nest with these settings. */
export function isHistoryOn(settings: Pick<VersionHistorySettings, "mode">): boolean {
  return settings.mode === HISTORY_ON_MODE;
}

/** A value in `nest.json` that can't be used. */
export type SettingWarning = {
  /** `versionHistory` when the whole value isn't an object. */
  key: string;
  /** The setting's value, or only the wrong list entry. For `repositories`, the entry's path. */
  value: unknown;
};

const megabytes = (count: number) => count * 1024 * 1024;

function isNestFolder(path: string): boolean {
  if (path.includes("\\") || isGitPath(path)) return false;
  return path.split("/").every((name) => name !== "" && name !== "." && name !== "..");
}

/** `private/` means `private`. Refusing it would send a private folder to the main history. */
const NestFolderSchema = z
  .string()
  .transform((path) => path.replace(/\/+$/u, ""))
  .refine(isNestFolder);
const PatternSchema = z.string().refine((pattern) => hidePatternProblem(pattern) === null);

/**
 * Read `versionHistory` from `nest.json`. Use the default for an invalid setting. Within a list,
 * skip only the invalid entries. Both cases produce warnings.
 *
 * Callers must resolve every `deviceOnlyFolders` warning before saving anything. Otherwise,
 * files in an omitted folder would go to the main history.
 */
export function parseVersionHistorySettings(value: unknown): {
  settings: VersionHistorySettings;
  warnings: SettingWarning[];
} {
  const defaults = defaultVersionHistorySettings();
  if (value === undefined) return { settings: defaults, warnings: [] };
  const record = z.record(z.string(), z.unknown()).safeParse(value);
  if (!record.success) return { settings: defaults, warnings: [{ key: "versionHistory", value }] };
  const values = new Map(Object.entries(record.data));
  const warnings: SettingWarning[] = [];

  function read<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
    if (!values.has(key)) return fallback;
    const parsed = schema.safeParse(values.get(key));
    if (parsed.success) return parsed.data;
    warnings.push({ key, value: values.get(key) });
    return fallback;
  }
  function readList<T>(key: string, entry: z.ZodType<T>, fallback: readonly T[]): readonly T[] {
    const entries = read<unknown[] | null>(key, z.array(z.unknown()), null);
    return (
      entries?.flatMap((item) => {
        const parsed = entry.safeParse(item);
        if (parsed.success) return [parsed.data];
        warnings.push({ key, value: item });
        return [];
      }) ?? fallback
    );
  }
  function readRepositories(): Map<string, RepositoryChoice> {
    const key = "repositories";
    const repositories = new Map<string, RepositoryChoice>();
    for (const [name, item] of Object.entries(read(key, z.record(z.string(), z.unknown()), {}))) {
      const path = NestFolderSchema.safeParse(name);
      const choice = RepositoryChoiceSchema.safeParse(item);
      if (path.success && choice.success) repositories.set(path.data, choice.data);
      else warnings.push({ key, value: name });
    }
    return repositories;
  }

  const saveDelayMinutes = read(
    "saveDelayMinutes",
    z.number().int().min(1).max(60),
    defaults.saveDelayMinutes,
  );
  const sizeLimitMB = read(
    "sizeLimitMB",
    z.number().int().positive().nullable(),
    DEFAULT_SIZE_LIMIT_MB,
  );
  const settings: VersionHistorySettings = {
    mode: read<VersionHistoryMode | null>("mode", ModeSchema, defaults.mode),
    saveDelayMinutes,
    maximumDelayMinutes: read(
      "maximumDelayMinutes",
      z.number().int().min(saveDelayMinutes).max(1440),
      Math.max(defaults.maximumDelayMinutes, saveDelayMinutes),
    ),
    sizeLimitBytes: sizeLimitMB === null ? null : megabytes(sizeLimitMB),
    excludePatterns: readList("excludePatterns", PatternSchema, defaults.excludePatterns),
    excludeGitIgnored: read("excludeGitIgnored", z.boolean(), defaults.excludeGitIgnored),
    deviceOnlyFolders: readList("deviceOnlyFolders", NestFolderSchema, defaults.deviceOnlyFolders),
    brainFolders: readList("brainFolders", BrainFolderSchema, defaults.brainFolders),
    repositories: readRepositories(),
    warningLimitGB: read("warningLimitGB", z.number().positive(), defaults.warningLimitGB),
  };
  return { settings, warnings };
}
