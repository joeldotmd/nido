import { plural, type TransferProgressReport, type TransferStage } from "@nido/core/move-review";
import { cn } from "@/lib/utils";

const STAGES: TransferStage[] = [
  "copying",
  "verifying",
  "removing-source",
  "updating-links",
  "finalizing",
];

const count = (value: number) => value.toLocaleString("en");

/** The step's line: "Copying: 1,200 of 6,000", "Updating links: 40 of 132 files". */
export function progressLine({ stage, entries, linkFiles }: TransferProgressReport): string {
  switch (stage) {
    case "copying":
      return `Copying: ${count(entries.copied)} of ${count(entries.total)}`;
    case "verifying":
      return "Checking that everything copied correctly";
    case "removing-source":
      return `Removing files from the old location: ${count(entries.removed)} of ${count(entries.total)}`;
    case "updating-links":
      return `Updating links: ${count(linkFiles.done)} of ${plural(linkFiles.total, "file")}`;
    case "finalizing":
      return "Finishing";
  }
}

/** How far through all five steps, 0 to 1: each step an equal part, filled by its counts. */
export function progressFraction({ stage, entries, linkFiles }: TransferProgressReport): number {
  const part = (done: number, total: number) => (total > 0 ? Math.min(done / total, 1) : 0);
  const within =
    stage === "copying"
      ? part(entries.copied, entries.total)
      : stage === "removing-source"
        ? part(entries.removed, entries.total)
        : stage === "updating-links"
          ? part(linkFiles.done, linkFiles.total)
          : 0;
  return (STAGES.indexOf(stage) + within) / STAGES.length;
}

/**
 * Before the move's record is written (`progress` null), or at a step this doesn't know, the bar
 * shows no amount and there's no line under it.
 */
export function MoveProgress({
  progress,
  label,
}: {
  progress: TransferProgressReport | null;
  /** What the bar is, for screen readers, such as "Rename". */
  label: string;
}) {
  const known = progress !== null && STAGES.includes(progress.stage) ? progress : null;
  const percent = known === null ? null : Math.round(progressFraction(known) * 100);
  const line = known === null ? null : progressLine(known);
  return (
    <div className="flex flex-col gap-2">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={line ?? undefined}
        className="bg-muted rounded-round h-(--progress-height) overflow-hidden"
      >
        <div
          className={cn(
            "bg-primary nido-motion-standard rounded-round h-full transition-[width]",
            // No amount yet: the whole track pulses, as a placeholder does.
            percent === null && "w-full animate-pulse opacity-40",
          )}
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
      {line === null ? null : <p className="text-navigation tabular-nums">{line}</p>}
    </div>
  );
}
