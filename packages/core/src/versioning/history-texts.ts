/** What users read about saving versions. Codes without a text here have none yet. */
import { savePauseText } from "./save-pause.js";

/** For a pause in a Nest's status. `savePauseText` names a missing private folder. */
export function historyPauseText(code: string): string | null {
  if (code === "storage-full") {
    return "Version history paused: not enough disk space. Free up at least 500 MB to continue.";
  }
  return code === "settings-mistake" ? savePauseText({ code }) : null;
}

/** For a notice in a Nest's status. Each entry goes on a line of its own. */
export function historyNoticeText(code: string): readonly string[] | null {
  if (code !== "move-stuck") return null;
  return [
    "This move is taking longer than usual. Its files won't be saved until it finishes.",
    "If it's stuck, run `nido web restart`, then `nido recover`.",
  ];
}

/** Shown when a monitor on another computer holds `writer.lock`. */
export function otherWriterText(deviceName: string): string {
  return `Versions are already being saved on \`${deviceName}\`. To save them here instead, stop Nido on \`${deviceName}\`.`;
}
