import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeTextAtomic } from "../filesystem/atomic-write.js";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { inspectPathChain } from "../filesystem/path-safety.js";
import type { SettingClient, SettingsIssue, SettingsSnapshot } from "./settings-contract.js";
import { validateSettingsEdit, type SettingsEdit } from "./settings-edits.js";
import { evaluateSettingsText, unreadableSettings } from "./settings-evaluate.js";
import { checkSourceLimits } from "./settings-limits.js";
import { applySettingsEdits } from "./settings-text-edit.js";
import { SettingsError } from "./settings-errors.js";

export type SettingsReadFileSystem = Pick<FileSystem, "stat" | "readText">;

export type ReadSettingsOptions = {
  /** Resolves the values for this client, its block first. */
  client?: SettingClient;
  fs?: SettingsReadFileSystem;
};

export type SettingsFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir" | "rename" | "remove"
> &
  Pick<Partial<FileSystem>, "writeTextExclusive">;

// Forward slashes: `inspectPathChain` splits the relative path on "/".
const SETTINGS_RELATIVE_PATH = ".nido/settings/settings.json";
const MAX_WRITE_ATTEMPTS = 3;

const SYMLINK_ISSUE: SettingsIssue = {
  severity: "error",
  code: "symlink",
  message:
    "settings.json or a folder above it is a symbolic link. Nido doesn't follow links here; use a regular file.",
};

const NOT_A_FILE_ISSUE: SettingsIssue = {
  severity: "error",
  code: "not-a-file",
  message: "settings.json isn't a regular file.",
};

function unreadableIssue(error: unknown): SettingsIssue {
  return {
    severity: "error",
    code: "unreadable",
    message: `Unable to read settings.json: ${plainFileErrorReason(error)}.`,
  };
}

type SettingsFileState =
  | { kind: "missing" }
  | { kind: "blocked"; issue: SettingsIssue }
  | { kind: "file"; text: string; revision: string };

export function settingsFilePath(homePath: string): string {
  return join(homePath, ".nido", "settings", "settings.json");
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function readSettingsFile(
  homePath: string,
  fs: SettingsReadFileSystem,
): Promise<SettingsFileState> {
  try {
    // Symlinks are a data-loss boundary: a linked file or folder is refused, never followed.
    const chainIssue = await inspectPathChain(fs, homePath, SETTINGS_RELATIVE_PATH);
    if (chainIssue) {
      const linked =
        chainIssue.kind === "symlink" ||
        chainIssue.kind === "root-symlink" ||
        chainIssue.kind === "root-ancestor-symlink";
      return { kind: "blocked", issue: linked ? SYMLINK_ISSUE : NOT_A_FILE_ISSUE };
    }

    const path = settingsFilePath(homePath);
    const entry = await fs.stat(path);
    if (!entry) return { kind: "missing" };
    if (entry.kind !== "file") return { kind: "blocked", issue: NOT_A_FILE_ISSUE };
    const text = await fs.readText(path);
    return { kind: "file", text, revision: hashText(text) };
  } catch (error) {
    // The file can disappear between stat and read. Translate system errors before showing them.
    const code = fileErrorCode(error);
    if (code === undefined) throw error;
    if (code === "ENOENT") return { kind: "missing" };
    return { kind: "blocked", issue: unreadableIssue(error) };
  }
}

function snapshotFrom(state: SettingsFileState, client: SettingClient | null): SettingsSnapshot {
  if (state.kind === "missing") {
    const { values, sources } = evaluateSettingsText("");
    return { status: "missing", revision: null, client, values, sources, issues: [] };
  }
  if (state.kind === "blocked") {
    const { values, sources, issues } = unreadableSettings([state.issue]);
    return { status: "invalid", revision: null, client, values, sources, issues };
  }
  const { readable, values, sources, issues } = evaluateSettingsText(state.text, client);
  const status = readable ? "ok" : "invalid";
  return { status, revision: state.revision, client, values, sources, issues };
}

/**
 * Reads `<home>/.nido/settings/settings.json`, resolved for `client` when one is given. A missing
 * file gives the defaults; nothing is created.
 */
export async function readSettings(
  homePath: string,
  options: ReadSettingsOptions = {},
): Promise<SettingsSnapshot> {
  const state = await readSettingsFile(homePath, options.fs ?? nodeFileSystem);
  return snapshotFrom(state, options.client ?? null);
}

// Queue writes per file in this process. Check the revision before the rename because other
// processes and editors don't share the queue.
const writeQueues = new Map<string, Promise<void>>();

function enqueueWrite<T>(path: string, task: () => Promise<T>): Promise<T> {
  const run = (writeQueues.get(path) ?? Promise.resolve()).then(task);
  const done = run.then(
    () => undefined,
    () => undefined,
  );
  writeQueues.set(path, done);
  void done.then(() => {
    if (writeQueues.get(path) === done) writeQueues.delete(path);
  });
  return run;
}

class RevisionChanged extends Error {}

async function ensureSettingsDirectory(homePath: string, fs: SettingsFileSystem): Promise<void> {
  const directory = join(homePath, ".nido", "settings");
  if ((await fs.stat(directory)) === null) await fs.mkdir(directory);
}

async function writeWithRetries(
  homePath: string,
  edit: SettingsEdit,
  fs: SettingsFileSystem,
): Promise<SettingsSnapshot> {
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt++) {
    const state = await readSettingsFile(homePath, fs);
    if (state.kind === "blocked") {
      throw new SettingsError(
        "settings-file-invalid",
        `${state.issue.message} Nothing was changed.`,
      );
    }
    const text = state.kind === "file" ? state.text : "";
    const current = evaluateSettingsText(text);
    if (!current.readable) {
      const reason = current.issues[0]?.message ?? "Unable to read settings.json.";
      throw new SettingsError(
        "settings-file-invalid",
        `${reason} Fix settings.json first; nothing was changed.`,
      );
    }

    const client = edit.client ?? null;
    const next = applySettingsEdits(text, edit);
    if (next === text) return snapshotFrom(state, client);
    const evaluated = evaluateSettingsText(next);
    if (!evaluated.readable) {
      throw new Error("Settings edit produced unreadable JSON");
    }
    checkSourceLimits(edit, evaluated.declaredSourceLimits);

    const expectedRevision = state.kind === "file" ? state.revision : null;
    try {
      // Only the first save creates `.nido/settings/`.
      await ensureSettingsDirectory(homePath, fs);
      await writeTextAtomic(fs, settingsFilePath(homePath), next, {
        beforeRename: async () => {
          const latest = await readSettingsFile(homePath, fs);
          const latestRevision = latest.kind === "file" ? latest.revision : null;
          if (latest.kind === "blocked" || latestRevision !== expectedRevision) {
            throw new RevisionChanged();
          }
        },
      });
      return snapshotFrom({ kind: "file", text: next, revision: hashText(next) }, client);
    } catch (error) {
      if (error instanceof RevisionChanged) continue;
      throw error;
    }
  }
  throw new SettingsError(
    "settings-conflict",
    "settings.json kept changing while Nido was saving. Nothing was changed; try again.",
  );
}

/**
 * Keeps the user's comments and formatting. With a client, the keys a client may set go in its
 * block and the rest are saved shared. Refuses a file with syntax errors or a symlinked path.
 */
export async function updateSettings(
  homePath: string,
  input: unknown,
  fs: SettingsFileSystem = nodeFileSystem,
): Promise<SettingsSnapshot> {
  const edit = validateSettingsEdit(input);
  return enqueueWrite(settingsFilePath(homePath), () => writeWithRetries(homePath, edit, fs));
}
