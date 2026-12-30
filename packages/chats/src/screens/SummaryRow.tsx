import { UiIcon } from "@nido/ui";
import { memo } from "react";
import type { SummaryWords } from "../client/reply-folds";

/**
 * The button toggles details below the row or opens the Summary sheet. Only the inline
 * version reports its expanded state. Pass the button to `onOpen` so the sheet can return
 * focus when it closes. The screen reader label spells out the duration.
 */
export const SummaryRow = memo(function SummaryRow({
  id,
  lead,
  rest,
  spoken,
  open = false,
  onOpen,
  controls,
  opens = "below",
}: SummaryWords & {
  id?: string;
  open?: boolean;
  onOpen: (row: HTMLButtonElement) => void;
  /** ID of the expanded section below the button. */
  controls?: string;
  opens?: "below" | "dialog";
}) {
  return (
    <button
      id={id}
      type="button"
      aria-expanded={opens === "below" ? open : undefined}
      aria-controls={opens === "below" && open ? controls : undefined}
      aria-haspopup={opens === "dialog" ? "dialog" : undefined}
      onClick={(event) => onOpen(event.currentTarget)}
      className="text-ui-sm text-muted-foreground hover:bg-accent focus-visible:ring-ring rounded-control -mx-1.5 flex min-h-(--chat-row-height) min-w-0 items-center gap-2 self-start px-1.5 text-start outline-none focus-visible:ring-(length:--focus-ring-width) max-sm:min-h-(--control-height)"
    >
      <span
        aria-hidden="true"
        className={`nido-motion-fast inline-flex shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
      >
        <UiIcon icon="ui.chats.step.open" size={15} />
      </span>
      <span aria-hidden="true" className="min-w-0 truncate">
        <span className="text-foreground font-medium">{lead}</span> · {rest}
      </span>
      <span className="sr-only">{spoken}</span>
    </button>
  );
});
