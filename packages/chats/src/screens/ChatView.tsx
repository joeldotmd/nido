import { Skeleton } from "@nido/ui";
import type { TimelineItem } from "../contract";
import { bubbleShape, Timeline, type TimelineProps, timelineColumn } from "./Timeline";

/**
 * While `items` is null, outline a message bubble and a few lines of reply
 * where they'll appear once `Timeline` takes over.
 */
export function ChatView({
  items,
  ...timeline
}: Omit<TimelineProps, "items"> & {
  items: readonly TimelineItem[] | null;
}) {
  if (items === null) {
    return (
      <div role="status" aria-label="Loading chat" className={timelineColumn}>
        <Skeleton className={`${bubbleShape} bg-muted h-11 w-[60%]`} />
        <div className="flex flex-col gap-2">
          {["w-full", "w-full", "w-2/3"].map((width, line) => (
            <Skeleton key={line} className={`h-4 ${width}`} />
          ))}
        </div>
      </div>
    );
  }
  return <Timeline {...timeline} items={items} />;
}
