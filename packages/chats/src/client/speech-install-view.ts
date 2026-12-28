import { formatDuration } from "@nido/core/durations";
import type { SpeechInstallEnd, SpeechInstallEvent, SpeechModel } from "../contract";
import { failureText, megabytes, type InstallView } from "./install-view";

/** What this window knows about a speech model install. */
export type SpeechInstallProgress =
  | { kind: "none" }
  /** `startedAt` uses this window's clock so the Home's clock can differ. */
  | { kind: "running"; bytes: number; totalBytes: number; startedAt: number }
  | { kind: "ended"; end: SpeechInstallEnd }
  | { kind: "refused"; message: string };

export function speechProgressFrom(
  event: SpeechInstallEvent,
  receivedAt: number,
): SpeechInstallProgress {
  if (event.type === "removed") return { kind: "none" };
  if (event.type === "install-ended") return { kind: "ended", end: event.end };
  const { bytes, totalBytes } = event.step;
  return { kind: "running", bytes, totalBytes, startedAt: receivedAt - event.elapsedMs };
}

/** Round to the nearest 50 MB. Below 50 MB, round to the nearest MB with a minimum of 1 MB. */
export function aboutSize(bytes: number): string {
  const step = 50_000_000;
  return `About ${megabytes(bytes < step ? bytes : Math.round(bytes / step) * step)}`;
}

/** The status, action, and messages for the dictation card and the row in Settings. */
export function speechInstallView(
  model: Pick<SpeechModel, "state" | "downloadBytes">,
  progress: SpeechInstallProgress,
  now: number,
): InstallView {
  const cancel = { kind: "cancel", label: "Cancel" } as const;
  if (progress.kind === "running") {
    const seconds = Math.max(0, Math.floor((now - progress.startedAt) / 1000));
    const done = Math.round(progress.bytes / 1_000_000);
    const total = megabytes(progress.totalBytes);
    const count = total.endsWith("GB")
      ? `${(done / 1_000).toFixed(1)} of ${total}…`
      : `${done} of ${total}…`;
    return {
      status: `Installing · ${formatDuration(seconds * 1_000).text}`,
      action: cancel,
      lines: [{ kind: "working", text: "Downloading", count }],
    };
  }
  if (progress.kind === "ended" && progress.end.kind === "installed") {
    return { status: null, action: null, lines: [{ kind: "done", text: "Dictation is ready." }] };
  }
  if (model.state === "installed") return { status: null, action: null, lines: [] };
  // The Home can report an install before this window receives its first progress event.
  if (model.state === "installing") {
    return {
      status: "Installing",
      action: cancel,
      lines: [{ kind: "working", text: "Downloading…" }],
    };
  }
  const status = "Not installed";
  const retry = { kind: "retry", label: "Try again" } as const;
  if (progress.kind === "refused") {
    return { status, action: retry, lines: [{ kind: "error", text: progress.message }] };
  }
  if (progress.kind === "ended" && progress.end.kind === "failed") {
    const text = failureText(progress.end.reason, "Dictation", null);
    return { status, action: retry, lines: [{ kind: "error", text }] };
  }
  const text =
    progress.kind === "ended"
      ? "Installation canceled."
      : `${aboutSize(model.downloadBytes)}. Speech is turned into text on this Home's computer.`;
  return {
    status,
    action: { kind: "install", label: "Install" },
    lines: [{ kind: "plain", text }],
  };
}
