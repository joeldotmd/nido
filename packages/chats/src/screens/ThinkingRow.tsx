import { UiIcon } from "@nido/ui";
import { useId, useState } from "react";
import { thinkingWords } from "../client/step-words";
import type { TimelineItem } from "../contract";
import { ReplyText } from "./ReplyText";

type ThinkingItem = Extract<TimelineItem, { kind: "thinking" }>;

const row =
  "text-ui-sm text-muted-foreground flex min-h-(--chat-row-height) min-w-0 items-center gap-2 max-sm:min-h-(--control-height)";

/**
 * While the summary streams, only "Thinking" appears among the reply's steps. Once the
 * summary is complete, the row becomes a "Thought" button with the duration if it took
 * at least 1s. Screen readers announce the duration in words and whether the row is open.
 *
 * Like an open step, an open thought has one border around the gray header and the
 * summary below it. The summary uses the chat background and renders Markdown in the
 * interface font. Long summaries scroll beneath the header.
 */
export function ThinkingRow({ item }: { item: ThinkingItem }) {
  const [open, setOpen] = useState(false);
  const textId = useId();
  const { verb, time } = thinkingWords(item);
  const icon = <UiIcon icon="ui.chats.step.think" size={16} />;
  if (item.endedAt === null) {
    return (
      <li className={row}>
        {icon}
        <span className="text-foreground font-medium whitespace-nowrap">{verb}</span>
      </li>
    );
  }
  return (
    <li
      className={
        open
          ? "border-border rounded-inset -mx-[7px] my-1 flex min-w-0 flex-col overflow-hidden border"
          : "flex min-w-0 flex-col"
      }
    >
      <button
        type="button"
        aria-label={time ? `${verb}, ${time.spoken}` : verb}
        aria-expanded={open}
        aria-controls={open ? textId : undefined}
        onClick={() => setOpen(!open)}
        className={`${row} group hover:bg-accent focus-visible:ring-ring px-1.5 text-start outline-none focus-visible:ring-(length:--focus-ring-width) ${open ? "bg-accent focus-visible:ring-inset" : "rounded-control -mx-1.5"}`}
      >
        {icon}
        <span className="text-foreground font-medium whitespace-nowrap">{verb}</span>
        {time ? <span className="shrink-0 text-[12.5px] tabular-nums">· {time.text}</span> : null}
        <span
          aria-hidden="true"
          className={`nido-motion-fast ms-auto inline-flex shrink-0 transition-[opacity,transform] ${open ? "rotate-90 opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}
        >
          <UiIcon icon="ui.chats.step.open" size={15} />
        </span>
      </button>
      {open ? (
        // Make the summary focusable so the arrow keys can scroll it.
        <div
          id={textId}
          role="region"
          aria-label={verb}
          tabIndex={0}
          className="nido-thought focus-visible:ring-ring max-h-42 overflow-auto px-3 py-2 outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset"
        >
          <ReplyText text={item.text} />
        </div>
      ) : null}
    </li>
  );
}
