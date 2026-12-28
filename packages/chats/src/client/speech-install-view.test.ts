import { expect, test } from "bun:test";
import {
  aboutSize,
  speechInstallView,
  speechProgressFrom,
  type SpeechInstallProgress,
} from "./speech-install-view";

const model = { state: "not-installed", downloadBytes: 716_514_953 } as const;
const base = { modelId: "sample", startedAt: "2026-12-28T08:00:00.000Z", elapsedMs: 48_000 };
const textOf = (
  progress: SpeechInstallProgress,
  state: "not-installed" | "installing" | "installed" = "not-installed",
) => {
  const { status, action, lines } = speechInstallView({ ...model, state }, progress, 100_000);
  return [
    status,
    action?.label ?? null,
    ...lines.map(({ text, count }) => (count ? `${text} ${count}` : text)),
  ];
};

test("shows the status, message, and action for each stage of a speech model install", () => {
  expect(textOf({ kind: "none" })).toEqual([
    "Not installed",
    "Install",
    "About 700 MB. Speech is turned into text on this Home's computer.",
  ]);
  const step = { kind: "downloading", bytes: 212_400_000, totalBytes: 716_514_953 } as const;
  const running = speechProgressFrom({ ...base, type: "install-step", step }, 100_000);
  expect(textOf(running)).toEqual(["Installing · 48s", "Cancel", "Downloading 212 of 717 MB…"]);
  const long = { ...step, bytes: 212_400_000, totalBytes: 1_037_000_000 };
  const event = { ...base, elapsedMs: 754_000, type: "install-step", step: long } as const;
  expect(textOf(speechProgressFrom(event, 100_000))).toEqual([
    "Installing · 12m 34s",
    "Cancel",
    "Downloading 0.2 of 1.0 GB…",
  ]);
  expect(speechProgressFrom({ type: "removed", modelId: "sample" }, 0)).toEqual({ kind: "none" });
  expect(textOf({ kind: "none" }, "installing")).toEqual(["Installing", "Cancel", "Downloading…"]);
  const ended = (end: Extract<SpeechInstallProgress, { kind: "ended" }>["end"]) =>
    textOf(speechProgressFrom({ ...base, type: "install-ended", end }, 0));
  expect(ended({ kind: "installed" })).toEqual([null, null, "Dictation is ready."]);
  expect(ended({ kind: "canceled" })).toEqual([
    "Not installed",
    "Install",
    "Installation canceled.",
  ]);
  expect(ended({ kind: "failed", reason: "integrity" })).toEqual([
    "Not installed",
    "Try again",
    "Download failed verification.",
  ]);
  expect(textOf({ kind: "refused", message: "Chats isn't running." })).toEqual([
    "Not installed",
    "Try again",
    "Chats isn't running.",
  ]);
  expect(textOf({ kind: "none" }, "installed")).toEqual([null, null]);
});

test("rounds downloads to the nearest 50 MB and smaller downloads to whole MB", () => {
  expect(aboutSize(716_514_953)).toBe("About 700 MB");
  expect(aboutSize(1_037_000_000)).toBe("About 1.1 GB");
  expect(aboutSize(43_100_000)).toBe("About 43 MB");
  expect(aboutSize(0)).toBe("About 1 MB");
});
