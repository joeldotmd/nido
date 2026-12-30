import { type CSSProperties, useEffect, useState } from "react";
import { type ChatStatus, statusTime } from "../client/status-words";

/** What the status line shows before its words: `chats.conversation.activityIndicator`. */
export type ActivityIndicator = "morphing-mark" | "dot";

/** Points per shape. Every shape has the same number, so one can morph into the next. */
const POINTS = 48;

/** Each shape's radius at angle `t`, from 0 to 1 of the mark's half width. */
const radii = {
  circle: () => 1,
  star: (t: number) => 0.86 + 0.14 * Math.cos(6 * t),
  square: (t: number) => {
    const c = Math.abs(Math.cos(t));
    const s = Math.abs(Math.sin(t));
    return 0.9 * (c ** 5 + s ** 5) ** (-1 / 5);
  },
  clover: (t: number) => 0.62 + 0.38 * Math.abs(Math.cos(2 * t)),
};

/** A shape as a CSS `polygon()`, in percents of the mark's box. */
function polygon(radius: (t: number) => number): string {
  const points = Array.from({ length: POINTS }, (_, i) => {
    const t = (i / POINTS) * Math.PI * 2;
    const r = radius(t) * 50;
    return `${(50 + r * Math.cos(t)).toFixed(2)}% ${(50 + r * Math.sin(t)).toFixed(2)}%`;
  });
  return `polygon(${points.join(", ")})`;
}

// The CSS animation in `globals.css` (`.nido-status-mark`) morphs between these.
const shapeVariables: Record<`--status-mark-${string}`, string> = {
  "--status-mark-circle": polygon(radii.circle),
  "--status-mark-star": polygon(radii.star),
  "--status-mark-square": polygon(radii.square),
  "--status-mark-clover": polygon(radii.clover),
};
const markShapes: CSSProperties = shapeVariables;

/**
 * Update the clock at whole-second intervals relative to the server timestamp. After a pause,
 * the next tick includes the time spent on hold.
 */
function useNow(since: string, held: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (held) return;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      const elapsed = Date.now() - Date.parse(since);
      const wait = 1000 - (((elapsed % 1000) + 1000) % 1000);
      timer = setTimeout(() => {
        setNow(Date.now());
        next();
      }, wait);
    };
    next();
    return () => clearTimeout(timer);
  }, [since, held]);
  return now;
}

/**
 * The status line at the end of a chat while its agent works, in one quiet row: the working mark,
 * the activity label and elapsed time, as in "Running tests · 12s". The mark is one blue shape
 * that turns slowly and morphs between a circle, a soft star, a rounded square and a clover, about
 * 6s a loop; with `indicator` at `dot`, a dot that grows a soft ring and fades, about 1.5s a pulse.
 * With reduced motion either holds still. `status` null: the agent isn't working, so nothing shows.
 *
 * The status region stays when the visible line disappears. It announces each new status,
 * then `replied` if present, including the reason a reply ended early. It skips error rows.
 * Screen readers ignore the visible line so they don't repeat the status or read the timer.
 */
export function StatusLine({
  status,
  replied,
  indicator,
}: {
  status: ChatStatus | null;
  replied: string | null;
  indicator: ActivityIndicator;
}) {
  // Only an end seen here is announced, not one that was over before the chat opened.
  const [sawWork, setSawWork] = useState(status !== null);
  if (status !== null && !sawWork) setSawWork(true);
  const said = status?.words ?? (sawWork ? (replied ?? "") : "");
  return (
    <>
      {status !== null ? <VisibleLine status={status} indicator={indicator} /> : null}
      <p role="status" data-below-reply="" className="sr-only">
        {said}
      </p>
    </>
  );
}

function VisibleLine({ status, indicator }: { status: ChatStatus; indicator: ActivityIndicator }) {
  return (
    <p
      aria-hidden="true"
      data-below-reply=""
      data-indicator={indicator}
      className="text-ui-sm text-muted-foreground flex min-h-(--chat-row-height) min-w-0 items-center gap-2 max-sm:min-h-(--control-height)"
    >
      <ActivityMark indicator={indicator} />
      <span dir="auto" className="text-foreground min-w-0 truncate">
        {status.words}
      </span>
      {status.since !== null ? (
        <ElapsedTime since={status.since} held={status.held ?? false} />
      ) : null}
    </p>
  );
}

/** The status line and JumpToLatest both keep this timer out of screen reader announcements. */
export function ElapsedTime({ since, held }: { since: string; held: boolean }) {
  const now = useNow(since, held);
  return (
    <span className="shrink-0 tabular-nums">
      · <span>{statusTime(since, now).text}</span>
    </span>
  );
}

/**
 * The status line and the current to-do step share the same 16px activity indicator.
 */
export function ActivityMark({ indicator }: { indicator: ActivityIndicator }) {
  return (
    <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center">
      {indicator === "dot" ? (
        <span className="nido-status-dot" />
      ) : (
        <span className="nido-status-mark" style={markShapes} />
      )}
    </span>
  );
}
