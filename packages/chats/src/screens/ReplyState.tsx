import { UiIcon } from "@nido/ui";
import type { ReplyEnd } from "../client/status-words";

const icons = { stopped: "ui.chats.step.stopped", refused: "ui.chats.denied" } as const;

/** Explains why a reply ended early, even when the agent sent no text. */
export function ReplyState({ end }: { end: ReplyEnd }) {
  return (
    <p className="text-ui-sm text-muted-foreground flex min-w-0 items-start gap-2 py-1">
      <UiIcon icon={icons[end.icon]} size={16} className="mt-0.5 shrink-0" />
      <span dir="auto" className="min-w-0 break-words">
        {end.words}
      </span>
    </p>
  );
}
