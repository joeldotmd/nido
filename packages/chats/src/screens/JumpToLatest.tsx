import { UiIcon } from "@nido/ui";
import type { ChatStatus } from "../client/status-words";
import { type ActivityIndicator, ActivityMark, ElapsedTime } from "./StatusLine";

/**
 * Paint the message box's fill over the chat surface so text can't show through.
 * A thin border and the card shadow keep the button distinct in every theme.
 */
export function JumpToLatest({
  status,
  indicator,
  onJump,
}: {
  status: ChatStatus | null;
  indicator: ActivityIndicator;
  onJump(event: { byKeyboard: boolean }): void;
}) {
  return (
    <button
      type="button"
      // Keyboard clicks have a click count of zero.
      onClick={(event) => onJump({ byKeyboard: event.detail === 0 })}
      className="nido-motion-fast group text-ui-sm bg-canvas focus-visible:border-ring focus-visible:ring-ring border-border shadow-nido-card rounded-control flex h-(--control-height) max-w-[80%] min-w-0 items-center gap-2 border-(length:--control-border-width) bg-[linear-gradient(var(--field-fill),var(--field-fill))] bg-origin-border pr-2.5 pl-3.5 outline-none focus-visible:ring-(length:--focus-ring-width)"
    >
      {status !== null ? (
        <>
          <ActivityMark indicator={indicator} />
          <span dir="auto" className="min-w-0 truncate">
            {status.words}
          </span>
          {status.since !== null ? (
            <span aria-hidden="true" className="text-muted-foreground flex shrink-0">
              <ElapsedTime since={status.since} held={status.held ?? false} />
            </span>
          ) : null}
          <span className="sr-only">Latest message</span>
        </>
      ) : (
        <span>Latest message</span>
      )}
      <UiIcon
        icon="ui.chats.latest"
        className="text-muted-foreground group-hover:text-foreground size-4 shrink-0"
      />
    </button>
  );
}
