import { type DurationText, formatDuration } from "@nido/core/durations";
import type { TimelineItem, TurnRecord } from "../contract";

/** Values of `chats.conversation.finishedReplies`. */
export type FinishedReplies = "answer-only" | "answer-and-notes";

type SummaryItem = Extract<TimelineItem, { kind: "summary" }>;

/**
 * A summary replaces the first item in `items` and hides the rest. The items stay in timeline
 * order. A summary covers either the whole reply’s work (`whole`) or one group of steps.
 */
export type ReplyFold = { summary: SummaryItem; whole: boolean; items: TimelineItem[] };

/**
 * A denial that stopped the reply stays visible so the reader can see why it ended.
 */
const inRun = (item: TimelineItem) =>
  item.kind === "step" || item.kind === "thinking" || (item.kind === "record" && !item.endedTurn);

/**
 * Only finished replies with steps get summaries. Text before the last step counts as notes.
 * With `answer-only`, one summary includes those notes. With `answer-and-notes`, notes stay
 * visible and separate groups of steps. Thoughts and permission decisions fold with the steps
 * but never count as steps. The to-do list stays outside every summary.
 */
export function replyFolds(
  items: readonly TimelineItem[],
  turns: readonly TurnRecord[],
  keep: FinishedReplies,
): ReplyFold[] {
  const byTurn = new Map<string | null, TimelineItem[]>();
  for (const item of items) {
    const own = byTurn.get(item.turnId);
    if (own) own.push(item);
    else byTurn.set(item.turnId, [item]);
  }
  return turns.flatMap((turn) => {
    if (turn.endedAt === null) return [];
    // A denied step never ran. Keep the permission record and exclude the step.
    const reply = (byTurn.get(turn.id) ?? []).filter(
      (item) => item.kind !== "message" && (item.kind !== "step" || item.status !== "denied"),
    );
    const lastStep = reply.findLastIndex((item) => item.kind === "step");
    if (lastStep === -1) return [];
    if (keep === "answer-only") {
      // Include thoughts and permission records immediately after the last step.
      let end = lastStep + 1;
      while (["record", "thinking", "plan"].includes(reply[end]?.kind ?? "")) end += 1;
      // `inRun` excludes the denial that stopped the reply.
      const work = reply.slice(0, end).filter((item) => inRun(item) || item.kind === "reply-text");
      const worked = Date.parse(turn.endedAt) - Date.parse(turn.startedAt);
      return fold(work, worked, true);
    }
    const runs: TimelineItem[][] = [];
    let previous: TimelineItem | undefined;
    for (const item of reply) {
      // The to-do list is drawn on its own, so it doesn't split a run.
      if (item.kind === "plan") continue;
      if (inRun(item)) {
        if (previous && inRun(previous)) runs.at(-1)?.push(item);
        else runs.push([item]);
      }
      previous = item;
    }
    return runs
      .filter((run) => run.some((item) => item.kind === "step"))
      .flatMap((run) => fold(run, span(run), false));
  });
}

/** The last item keeps the summary ID stable when older rows of the same reply load above it. */
function fold(items: TimelineItem[], durationMs: number, whole: boolean): ReplyFold[] {
  const last = items.at(-1);
  if (!last) return [];
  const steps = items.filter((item) => item.kind === "step");
  const folded: ReplyFold = {
    summary: {
      id: `${last.id}:summary`,
      turnId: last.turnId,
      kind: "summary",
      durationMs: Math.max(0, durationMs),
      steps: steps.length,
      failedSteps: steps.filter((step) => step.status === "failed").length,
    },
    whole,
    items,
  };
  return [folded];
}

/** Measure from the earliest start to the latest end, even when steps overlap. */
function span(run: readonly TimelineItem[]): number {
  const times = run.flatMap((item) =>
    item.kind === "step"
      ? [Date.parse(item.startedAt), Date.parse(item.endedAt ?? item.startedAt)]
      : [],
  );
  return Math.max(...times) - Math.min(...times);
}

/** The two visible parts of the label and the full screen reader label. */
export type SummaryWords = { lead: string; rest: string; spoken: string };

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? "" : "s"}`;

/**
 * A whole reply leads with elapsed time. A group between notes leads with the step count.
 * Both include a failure count only if a step failed.
 */
export function summaryWords(fold: ReplyFold): SummaryWords {
  const { durationMs, steps, failedSteps } = fold.summary;
  const time: DurationText = formatDuration(durationMs);
  const failed = failedSteps > 0 ? [`${failedSteps} failed`] : [];
  const parts = fold.whole
    ? { lead: `Worked for ${time.text}`, rest: [count(steps, "step"), ...failed] }
    : { lead: count(steps, "step"), rest: [time.text, ...failed] };
  const heard = fold.whole
    ? [`Worked for ${time.spoken}`, count(steps, "step"), ...failed]
    : [count(steps, "step"), time.spoken, ...failed];
  return { lead: parts.lead, rest: parts.rest.join(" · "), spoken: heard.join(", ") };
}
