import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  fileErrorCode,
  handoverRecordPath,
  isProcessAlive,
  isSameProcess,
  isTakenOverNote,
  pausedRecordPath,
  readHandoverRecord,
  readPausedRecord,
  readRecordFile,
  takenOverNotePath,
  takenOverNotesFolder,
  writeTextFileAtomic,
  type HandoverRecord,
  type PausedRecord,
  type RecordedProcess,
  type TakenOverNote,
} from "@nido/core";
import { startedAfter } from "./process-start.js";

/** Names this process, as of now: it was running then, so a later process with its ID can't match. */
export function thisProcess(): RecordedProcess {
  return { pid: process.pid, startedAt: new Date().toISOString() };
}

/** Whether `recorded` is still that process: alive, and not one that got its ID later. */
export async function isRecordedProcessRunning(recorded: RecordedProcess): Promise<boolean> {
  if (!isProcessAlive(recorded.pid)) return false;
  return (await startedAfter(recorded.pid, recorded.startedAt)) !== true;
}

/**
 * Whether `recorded` names this process. A `bun --watch` rerun is the same process, so a record an
 * earlier run wrote names it too.
 */
export async function namesThisProcess(recorded: RecordedProcess): Promise<boolean> {
  return recorded.pid === process.pid && (await isRecordedProcessRunning(recorded));
}

/**
 * Checks a few recorded processes over and over, as the paused monitor does every second. Whether
 * one is alive is checked each time; its start time, which starts `ps` or PowerShell, at most every
 * `startCheckMs`.
 */
export function createProcessCheck(
  startCheckMs = 10_000,
): (p: RecordedProcess) => Promise<boolean> {
  const checkedAt = new Map<string, number>();
  return async (recorded) => {
    if (!isProcessAlive(recorded.pid)) return false;
    const key = `${recorded.pid}@${recorded.startedAt}`;
    const last = checkedAt.get(key);
    if (last !== undefined && Date.now() - last < startCheckMs) return true;
    if ((await startedAfter(recorded.pid, recorded.startedAt)) === true) return false;
    checkedAt.set(key, Date.now());
    return true;
  };
}

/** Writes a record beside its place, then renames it there, so a reader never sees it missing. */
async function writeRecord(path: string, record: object): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeTextFileAtomic(path, `${JSON.stringify(record, null, 2)}\n`);
}

export function writeHandoverRecord(stateFolder: string, record: HandoverRecord): Promise<void> {
  return writeRecord(handoverRecordPath(stateFolder), record);
}

export function writePausedRecord(stateFolder: string, record: PausedRecord): Promise<void> {
  return writeRecord(pausedRecordPath(stateFolder), record);
}

export function writeTakenOverNote(stateFolder: string, note: TakenOverNote): Promise<void> {
  return writeRecord(takenOverNotePath(stateFolder, note.pid), note);
}

/** Removes the handover record while it names `process`, and never one that names another. */
export async function removeHandoverRecordOf(
  stateFolder: string,
  recorded: RecordedProcess,
): Promise<void> {
  const record = await readHandoverRecord(stateFolder);
  if (record && isSameProcess(record, recorded)) {
    await rm(handoverRecordPath(stateFolder), { force: true });
  }
}

/** Removes the paused record while it names `recorded`. */
export async function removePausedRecordOf(
  stateFolder: string,
  recorded: RecordedProcess,
): Promise<void> {
  const record = await readPausedRecord(stateFolder);
  if (record && isSameProcess(record, recorded)) {
    await rm(pausedRecordPath(stateFolder), { force: true });
  }
}

/** The paused monitor's own stop request, apart from the one the monitor holding the lock reads. */
export function pausedStopRequestPath(stateFolder: string): string {
  return join(stateFolder, "paused-stop-requested");
}

/** Removes a stop request at `path` and says whether there was one. */
export async function consumeStopRequestAt(path: string): Promise<boolean> {
  try {
    await readFile(path, "utf8");
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return false;
    throw error;
  }
  await rm(path, { force: true });
  return true;
}

/** The taken-over note for this process, if a newer dev build left one. */
export async function takenOverNoteForThisProcess(
  stateFolder: string,
): Promise<TakenOverNote | null> {
  const note = await readRecordFile(takenOverNotePath(stateFolder, process.pid), isTakenOverNote);
  return note && (await namesThisProcess(note)) ? note : null;
}

/** Removes the taken-over notes of processes that are gone. */
export async function removeGoneTakenOverNotes(stateFolder: string): Promise<void> {
  const folder = takenOverNotesFolder(stateFolder);
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return;
    throw error;
  }
  for (const name of names) {
    const path = join(folder, name);
    const note = await readRecordFile(path, isTakenOverNote).catch(() => null);
    if (note && (await isRecordedProcessRunning(note))) continue;
    await rm(path, { force: true }).catch(() => undefined);
  }
}
