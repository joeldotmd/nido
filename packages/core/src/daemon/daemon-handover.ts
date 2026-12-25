import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import type { NidoCopy } from "./daemon-contract.js";

// A handover record pauses the service's monitor instead of stopping it. Only the dev monitor the
// record names may run until the record is gone.

/**
 * `startedAt` is a time the process was already running, so a process that started after it only
 * reused the PID.
 */
export type RecordedProcess = { pid: number; startedAt: string };

/** Names the dev monitor that holds the monitor, the copy it runs from and what started it. */
export type HandoverRecord = RecordedProcess & {
  schema: "nido.daemon-handover.v1";
  copy: NidoCopy;
  /** The process that started the dev monitor, such as `nido web`. Null when nothing did. */
  starter: RecordedProcess | null;
};

/** Written by the service's monitor while it's paused. Its process keeps running. */
export type PausedRecord = RecordedProcess & {
  schema: "nido.daemon-paused.v1";
  copy: NidoCopy;
  /** When it paused. */
  since: string;
};

/** Left for a dev monitor a newer dev build took over from, so it never takes the monitor back. */
export type TakenOverNote = RecordedProcess & {
  schema: "nido.daemon-taken-over.v1";
  /** The checkout of the dev build that took over. */
  by: string;
};

export function handoverRecordPath(stateFolder: string): string {
  return join(stateFolder, "handover.json");
}

export function pausedRecordPath(stateFolder: string): string {
  return join(stateFolder, "paused.json");
}

/** The folder of taken-over notes, one per process: `<pid>.json`. */
export function takenOverNotesFolder(stateFolder: string): string {
  return join(stateFolder, "taken-over");
}

export function takenOverNotePath(stateFolder: string, pid: number): string {
  return join(takenOverNotesFolder(stateFolder), `${pid}.json`);
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

export function isRecordedProcess(value: unknown): value is RecordedProcess {
  return (
    isObject(value) &&
    "pid" in value &&
    typeof value.pid === "number" &&
    "startedAt" in value &&
    typeof value.startedAt === "string"
  );
}

function isCopy(value: unknown): value is NidoCopy {
  return (
    isObject(value) &&
    "folder" in value &&
    typeof value.folder === "string" &&
    "installed" in value &&
    typeof value.installed === "boolean"
  );
}

export function isHandoverRecord(value: unknown): value is HandoverRecord {
  return (
    isRecordedProcess(value) &&
    "schema" in value &&
    value.schema === "nido.daemon-handover.v1" &&
    "copy" in value &&
    isCopy(value.copy) &&
    "starter" in value &&
    (value.starter === null || isRecordedProcess(value.starter))
  );
}

export function isPausedRecord(value: unknown): value is PausedRecord {
  return (
    isRecordedProcess(value) &&
    "schema" in value &&
    value.schema === "nido.daemon-paused.v1" &&
    "copy" in value &&
    isCopy(value.copy) &&
    "since" in value &&
    typeof value.since === "string"
  );
}

export function isTakenOverNote(value: unknown): value is TakenOverNote {
  return (
    isRecordedProcess(value) &&
    "schema" in value &&
    value.schema === "nido.daemon-taken-over.v1" &&
    "by" in value &&
    typeof value.by === "string"
  );
}

/** Reads a JSON record: null when there's no file, or it isn't valid or in the expected shape. */
export async function readRecordFile<T>(
  path: string,
  isRecord: (value: unknown) => value is T,
): Promise<T | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return null;
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function readHandoverRecord(stateFolder: string): Promise<HandoverRecord | null> {
  return readRecordFile(handoverRecordPath(stateFolder), isHandoverRecord);
}

export function readPausedRecord(stateFolder: string): Promise<PausedRecord | null> {
  return readRecordFile(pausedRecordPath(stateFolder), isPausedRecord);
}

export function readTakenOverNote(stateFolder: string, pid: number): Promise<TakenOverNote | null> {
  return readRecordFile(takenOverNotePath(stateFolder, pid), isTakenOverNote);
}

/** Whether two records name the same process: the same ID, written at the same time. */
export function isSameProcess(a: RecordedProcess, b: RecordedProcess): boolean {
  return a.pid === b.pid && a.startedAt === b.startedAt;
}
