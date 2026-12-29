import { fromRow, type ChatTimeline } from "@nido/chats/client";

/**
 * Estimate row heights on the low side. Drawing a few extra rows is safer than leaving
 * a gap at the top of the first frame.
 */
const LINE = 24;
const CHARACTERS = 100;
const GAP = 24;

/** The newest whole turns that fill a view of this height, for a chat's first frame. */
export function turnsThatFill(timeline: ChatTimeline, height: number): ChatTimeline {
  const { items } = timeline;
  let filled = 0;
  for (let index = items.length - 1; index > 0; index--) {
    const item = items[index]!;
    // Steps and thoughts can be folded away, so only text counts.
    if (item.kind === "message" || item.kind === "reply-text") {
      filled += GAP + LINE * Math.ceil(item.text.length / CHARACTERS);
    }
    // Start at a turn boundary so adding earlier rows won’t change the layout of this turn.
    if (filled >= height && items[index - 1]!.turnId !== item.turnId) {
      return fromRow(timeline, item.id);
    }
  }
  return timeline;
}
