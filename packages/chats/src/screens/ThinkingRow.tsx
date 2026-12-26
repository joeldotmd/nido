import { UiIcon } from "@nido/ui";
import { useId, useState } from "react";
import { thinkingWords } from "../client/step-words";
import type { TimelineItem } from "../contract";
import { ReplyText } from "./ReplyText";

type ThinkingItem = Extract<TimelineItem, { kind: "thinking" }>;

const row =
  "text-ui-sm text-muted-foreground flex min-h-7.5 min-w-0 items-center gap-2 max-sm:min-h-9";

/**
 * The agent's thinking, as one quiet row among a reply's steps: "Thinking" while it thinks, then a
 * button, "Thought · 6s", that opens the thinking in place, under the row, as Markdown in the
 * interface's font. Long thoughts scroll inside the block once it reaches its maximum height. The text never shows while it streams. Screen readers hear
 * "Thought, 6 seconds", and whether it's open. It's an item of the list `ChatView` puts a reply's
 * steps in.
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
    <li className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-label={time ? `${verb}, ${time.spoken}` : verb}
        aria-expanded={open}
        aria-controls={open ? textId : undefined}
        onClick={() => setOpen(!open)}
        className={`${row} hover:bg-muted rounded-menu-item -mx-1.5 px-1.5 text-start`}
      >
        {icon}
        <span className="text-foreground font-medium whitespace-nowrap">{verb}</span>
        {time ? <span className="shrink-0 text-[12.5px] tabular-nums">· {time.text}</span> : null}
        {open ? <UiIcon icon="ui.tree.expanded" size={14} /> : null}
      </button>
      {open ? (
        // Focusable, so its text scrolls with the keys too.
        <div
          id={textId}
          role="region"
          aria-label={verb}
          tabIndex={0}
          className="nido-thought border-divider bg-subtle rounded-multiline ms-4.5 mt-0.5 mb-1.5 max-h-42 overflow-auto border px-3 py-2"
        >
          <ReplyText text={item.text} />
        </div>
      ) : null}
    </li>
  );
}
