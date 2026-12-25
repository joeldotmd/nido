// Plays a recorded Chats event stream back with its timing, so the demo and the stories show a
// reply streaming in with no agent. It imports types only, so it runs in the browser too.
import type { ChatsEvent } from "../contract";

/** How long an event waits after the one before when no later event holds a time. */
const UNTIMED_STEP_MS = 100;

/** The latest time `value` holds in a field whose name ends in `At`, in ms. */
function latestTime(value: unknown): number | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  let latest: number | undefined;
  for (const [key, each] of Object.entries(value)) {
    const time =
      typeof each === "string"
        ? key.endsWith("At")
          ? Date.parse(each)
          : Number.NaN
        : (latestTime(each) ?? Number.NaN);
    if (!Number.isNaN(time) && (latest === undefined || time > latest)) latest = time;
  }
  return latest;
}

/**
 * Return millisecond offsets from the first timed event. Use each event's latest timestamp, such
 * as `endedAt`, `sentAt` or `lastActivityAt`, without moving backward. Space untimed events such
 * as streamed text evenly between surrounding timestamps.
 */
export function replayTimes(events: readonly ChatsEvent[]): number[] {
  const own = events.map(latestTime);
  const start = own.find((time) => time !== undefined) ?? 0;
  // Each timed event, never before the one ahead of it.
  const timed: { index: number; at: number }[] = [];
  for (const [index, time] of own.entries()) {
    if (time === undefined) continue;
    timed.push({ index, at: Math.max(time - start, timed.at(-1)?.at ?? 0) });
  }
  const times: number[] = [];
  let before = { index: -1, at: 0 };
  let next = 0;
  for (let index = 0; index < events.length; index++) {
    const after = timed[next];
    if (after?.index === index) {
      times.push(after.at);
      before = after;
      next++;
      continue;
    }
    const steps = index - before.index;
    times.push(
      Math.round(
        after
          ? before.at + ((after.at - before.at) * steps) / (after.index - before.index)
          : before.at + UNTIMED_STEP_MS * steps,
      ),
    );
  }
  return times;
}

/**
 * Plays `events` from the one after number `after` (the chat's `seq`), calling `play` with each at
 * its time from `replayTimes`, counted from the first one played. Gives a function that stops it.
 */
export function replayEvents(
  events: readonly ChatsEvent[],
  play: (event: ChatsEvent) => void,
  { after = 0 }: { after?: number } = {},
): () => void {
  const times = replayTimes(events);
  const first = events.findIndex(({ seq }) => seq > after);
  if (first === -1) return () => {};
  let index = first;
  // The time of the event played last; the next one waits for the difference.
  let now = times[first] ?? 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const playDue = () => {
    for (; index < events.length; index++) {
      const at = times[index] ?? now;
      if (at > now) {
        timer = setTimeout(playDue, at - now);
        now = at;
        return;
      }
      const event = events[index];
      if (event) play(event);
    }
    timer = undefined;
  };
  timer = setTimeout(playDue, 0);
  return () => {
    clearTimeout(timer);
    index = events.length;
  };
}
