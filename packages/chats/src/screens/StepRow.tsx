import { UiIcon } from "@nido/ui";
import { type StepMark, stepWords } from "../client/step-words";
import type { TimelineItem } from "../contract";

type StepItem = Extract<TimelineItem, { kind: "step" }>;

const kindIcons = {
  read: "ui.chats.step.read",
  edit: "ui.chats.step.edit",
  delete: "ui.chats.step.other",
  move: "ui.chats.step.other",
  search: "ui.chats.step.search",
  execute: "ui.chats.step.run",
  think: "ui.chats.step.think",
  fetch: "ui.chats.step.fetch",
  "switch-mode": "ui.chats.step.other",
  other: "ui.chats.step.other",
} as const satisfies Record<StepItem["stepKind"], string>;

const marks = {
  done: { icon: "ui.chats.step.done", name: "Done", color: "text-status-success-foreground" },
  failed: { icon: "ui.chats.step.failed", name: "Failed", color: "text-status-error-foreground" },
  stopped: { icon: "ui.chats.step.stopped", name: "Stopped", color: "text-muted-foreground" },
} as const satisfies Record<StepMark, { icon: string; name: string; color: string }>;

/**
 * One step of a reply, as one quiet row: an icon for its kind, the verb, the detail in the code
 * font, how long it took when that was a second or more, and a check, a cross or a stop mark. While
 * it runs the verb says so ("Running") and no mark shows. A kind with no verb shows the agent's own
 * title. It's an item of the list `ChatView` puts a reply's steps in.
 */
export function StepRow({ step }: { step: StepItem }) {
  const { verb, detail, mark, time } = stepWords(step);
  const shown = mark && marks[mark];
  return (
    <li className="text-ui-sm text-muted-foreground flex min-h-7.5 min-w-0 items-center gap-2 max-sm:min-h-9">
      <UiIcon icon={kindIcons[step.stepKind]} size={16} />
      {verb ? <span className="text-foreground font-medium whitespace-nowrap">{verb}</span> : null}
      <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{detail}</span>
      {time ? (
        <span className="shrink-0 text-[12.5px] tabular-nums">
          <span aria-hidden="true">{time.text}</span>
          <span className="sr-only">{time.spoken}</span>
        </span>
      ) : null}
      {shown ? (
        <span
          role="img"
          aria-label={shown.name}
          title={shown.name}
          className={`inline-flex shrink-0 ${shown.color}`}
        >
          <UiIcon icon={shown.icon} size={15} />
        </span>
      ) : null}
    </li>
  );
}
