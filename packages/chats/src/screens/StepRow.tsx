import { UiIcon } from "@nido/ui";
import type { ReactNode } from "react";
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
 * title. It's an item of the list `Timeline` puts a reply's steps in.
 *
 * With `onOpen`, a finished step becomes a button. `opens` determines where the details appear.
 * - `below` (desktop) uses `aria-expanded` to report whether the step is open. The chevron
 *   appears on hover, on keyboard focus, or while the step is open. When open, the button
 *   forms the gray header, and one border surrounds the header and details.
 * - `dialog` (phone) announces a dialog and hides the chevron.
 * - `here` opens the details in the current sheet and always shows the chevron.
 * `onOpen` receives the button so focus can return to it when the details close.
 */
export function StepRow({
  step,
  open = false,
  onOpen,
  controls,
  opens = "below",
  children,
}: {
  step: StepItem;
  open?: boolean;
  onOpen?: (row: HTMLButtonElement) => void;
  /** The ID of the details the button shows below it. */
  controls?: string;
  opens?: "below" | "dialog" | "here";
  /** Pass the desktop details only while the step is open. */
  children?: ReactNode;
}) {
  const { verb, detail, mark, time } = stepWords(step);
  const shown = mark && marks[mark];
  const parts = (
    <>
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
    </>
  );
  const row =
    "text-ui-sm text-muted-foreground flex min-h-(--chat-row-height) min-w-0 items-center gap-2 max-sm:min-h-(--control-height)";
  if (!onOpen || !mark) return <li className={row}>{parts}</li>;
  return (
    <li
      className={
        open
          ? "border-border rounded-inset -mx-[7px] my-1 flex min-w-0 flex-col overflow-hidden border"
          : "flex min-w-0"
      }
    >
      <button
        type="button"
        aria-expanded={opens === "below" ? open : undefined}
        aria-controls={opens === "below" && open ? controls : undefined}
        aria-haspopup={opens === "dialog" ? "dialog" : undefined}
        onClick={(event) => onOpen(event.currentTarget)}
        className={`${row} group hover:bg-accent focus-visible:ring-ring px-1.5 text-start outline-none focus-visible:ring-(length:--focus-ring-width) ${open ? "bg-accent focus-visible:ring-inset" : "rounded-control -mx-1.5 flex-1"}`}
      >
        {parts}
        {opens !== "dialog" ? (
          <span
            aria-hidden="true"
            className={`nido-motion-fast inline-flex shrink-0 transition-[opacity,transform] ${open ? "rotate-90 opacity-100" : opens === "here" ? "" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"}`}
          >
            <UiIcon icon="ui.chats.step.open" size={15} />
          </span>
        ) : null}
      </button>
      {children}
    </li>
  );
}
