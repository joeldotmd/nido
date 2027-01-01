import { z } from "zod";
import type { DeviceIdentity } from "./device-identity.js";
import type { SaveFileList } from "./save-file-list.js";
import { historyOf, pathAndFolders, type HistoryKind, type SkipRule } from "./save-rules.js";
import type { VersionHistorySettings } from "./version-history-settings.js";

/** Why a version was saved. `before` and `change` belong to a big change, such as a move. */
export type SaveReason =
  | "delay"
  | "max-delay"
  | "before"
  | "change"
  | "daily"
  | "startup"
  | "shutdown"
  | "manual"
  | "import";

export type VersionChange = {
  id: string;
  /** How its record says it ended, or `before` for a save made before it starts. */
  outcome: string;
  /** What kind of change it was, such as `move`. */
  action?: string;
  /** Nest paths. */
  from?: string;
  to?: string;
};

/** What the caller knows about a save. Both histories get the same text, minus private names. */
export type SaveText = {
  reason: SaveReason;
  /** The version's name. Without one it's "Saved changes". */
  name?: string | undefined;
  /** The changes this version belongs to. A name that holds item names needs their paths here. */
  changes?: readonly VersionChange[] | undefined;
  /** Who asked, such as `cli`. */
  client?: string | undefined;
  note?: string | undefined;
};

/** Files a version no longer has because of a rule, not because they were deleted. */
export type LeftFiles =
  /** The file, or the folder that the rule left out with everything inside. */
  | { rule: SkipRule | "moved-to-main"; path: string }
  /** Without names, because the main history can leave this device. */
  | { rule: "moved-to-device-only"; count: number };

const DEFAULT_NAME = "Saved changes";
const CLIENT_MAX_LENGTH = 64;
const NOTE_MAX_LENGTH = 500;

/** Line breaks and control characters become a space, so no text can add a line of its own. */
function oneLine(text: string, max = Infinity): string {
  const line = text.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return max === Infinity ? line : [...line].slice(0, max).join("").trim();
}

/**
 * The text for one of the two histories. As soon as a folder is device-only, the main history gets
 * no note, and no name or path of a change that touches such a folder.
 */
export function textFor(
  history: HistoryKind,
  text: SaveText,
  settings: VersionHistorySettings,
): SaveText & {
  /** Whether the version says something of its own, so it's written even without changed files. */
  hasOwnText: boolean;
} {
  const note = oneLine(text.note ?? "", NOTE_MAX_LENGTH) || undefined;
  const name = oneLine(text.name ?? "") || undefined;
  const changes = text.changes ?? [];
  const hasPrivateFolders = settings.deviceOnlyFolders.length > 0;
  const isPublic = ({ from, to }: VersionChange) => {
    const paths = [from, to].filter((path) => path !== undefined);
    return paths.length > 0 && paths.every((path) => historyOf(path, settings) === "main");
  };
  const nameIsPrivate = hasPrivateFolders && !(changes.length > 0 && changes.every(isPublic));
  if (history === "device-only") {
    const hasOwnText =
      hasPrivateFolders && (note !== undefined || (name !== undefined && nameIsPrivate));
    return { ...text, name, note, hasOwnText };
  }
  const shownName = nameIsPrivate ? undefined : name;
  const shownNote = hasPrivateFolders ? undefined : note;
  return {
    ...text,
    name: shownName,
    note: shownNote,
    changes: hasPrivateFolders
      ? changes.map((change) =>
          isPublic(change) ? change : { id: change.id, outcome: change.outcome },
        )
      : changes,
    hasOwnText: shownName !== undefined || shownNote !== undefined,
  };
}

/** Why the files in `removed`, which one history no longer has, left it. Deleted files aren't listed. */
export function leftFiles(
  removed: readonly string[],
  history: HistoryKind,
  list: Pick<SaveFileList, "skipped" | "privateRecords"> &
    Record<"main" | "deviceOnly", Pick<ReadonlySet<string>, "has">>,
  settings: VersionHistorySettings,
): LeftFiles[] {
  const left = new Map<string, LeftFiles>();
  let hidden = 0;
  for (const path of removed) {
    const skipped = pathAndFolders(path).find((candidate) => list.skipped.has(candidate));
    const rule = skipped === undefined ? undefined : list.skipped.get(skipped);
    const moved = (history === "main" ? list.deviceOnly : list.main).has(path);
    if (!moved && rule === undefined) continue;
    if (history === "main" && historyOf(path, settings, list.privateRecords) === "device-only") {
      hidden += 1;
    } else if (skipped !== undefined && rule !== undefined) {
      left.set(skipped, { rule, path: skipped });
    } else {
      left.set(path, { rule: "moved-to-main", path });
    }
  }
  const named = [...left.values()];
  return hidden === 0 ? named : [...named, { rule: "moved-to-device-only", count: hidden }];
}

/** The first line is the version's name. The lines at the end hold what readers look up. */
export function buildSaveMessage(
  text: SaveText,
  save: { id: string; device: DeviceIdentity; left: readonly LeftFiles[] },
): string {
  const lines: string[] = [];
  const add = (key: string, value: string | undefined | null) => {
    if (value) lines.push(`Nido-${key}: ${value}`);
  };
  add("Reason", text.reason);
  add("Save", save.id);
  add("Device", save.device.id);
  add("Device-Name", save.device.name);
  add("Client", oneLine(text.client ?? "", CLIENT_MAX_LENGTH));
  add("Note", oneLine(text.note ?? "", NOTE_MAX_LENGTH));
  for (const change of text.changes ?? []) {
    add("Change", oneLine(`${change.id} ${change.outcome}`));
    add("Action", change.action && oneLine(change.action));
    // As JSON, so a line break in a file name stays inside the value.
    add("From", change.from && JSON.stringify(change.from));
    add("To", change.to && JSON.stringify(change.to));
  }
  for (const files of save.left) add("Left", JSON.stringify(files));
  return `${oneLine(text.name ?? "") || DEFAULT_NAME}\n\n${lines.join("\n")}\n`;
}

/** What a version's message says. `reason` is missing when Nido didn't write it. */
export type SavedText = {
  name: string;
  reason?: string;
  save?: string;
  device?: string;
  deviceName?: string;
  client?: string;
  note?: string;
  changes: VersionChange[];
  /** Files that a rule removed, by the file or the folder the rule left out. */
  left: { rule: string; path: string }[];
  movedToDeviceOnly: number;
};

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const LeftSchema = z.union([
  z.object({ rule: z.literal("moved-to-device-only"), count: z.number().int().min(0) }),
  z.object({ rule: z.string(), path: z.string().min(1) }),
]);

/** Reads what `buildSaveMessage` wrote. It skips lines it doesn't know, such as a newer Nido's. */
export function parseSaveMessage(message: string): SavedText {
  const [name = "", ...rest] = message.trim().split("\n");
  const text: SavedText = { name: name.trim(), changes: [], left: [], movedToDeviceOnly: 0 };
  // Only the last paragraph counts, and only when all of it is Nido's.
  const lines = rest
    .slice(rest.lastIndexOf("") + 1)
    .map((line) => /^Nido-([\w-]+): (.*)$/u.exec(line));
  if (rest.length === 0 || lines.includes(null)) return text;
  for (const line of lines) {
    const [, key, value = ""] = line ?? [];
    const change = text.changes.at(-1);
    if (key === "Reason") text.reason = value;
    else if (key === "Save") text.save = value;
    else if (key === "Device") text.device = value;
    else if (key === "Device-Name") text.deviceName = value;
    else if (key === "Client") text.client = value;
    else if (key === "Note") text.note = value;
    else if (key === "Change") {
      const [id = "", ...outcome] = value.split(" ");
      text.changes.push({ id, outcome: outcome.join(" ") });
    } else if (key === "Action" && change) change.action = value;
    else if ((key === "From" || key === "To") && change) {
      const path = parseJson(value);
      if (typeof path === "string") change[key === "From" ? "from" : "to"] = path;
    } else if (key === "Left") {
      const left = LeftSchema.safeParse(parseJson(value)).data;
      if (left && "count" in left) text.movedToDeviceOnly += left.count;
      else if (left) text.left.push(left);
    }
  }
  return text;
}
