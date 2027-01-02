import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useLayoutEffect, useRef, useState } from "react";
import type { WaitingMessage } from "../contract";
import { writeClipboard } from "./MessageActions";
import { FULL_WIDTH, MessageBubble } from "./Timeline";

/** `failure` is null during Undo send and holds the reason if Undo send or Send now fails. */
export type UndoState = { failure: string | null };

export type WaitingMessagesProps = {
  messages: readonly WaitingMessage[];
  /** Keys of local messages missing from the server's waiting list, including refusals. */
  unsent?: ReadonlySet<string>;
  /** Undo state by message key. A pending request disables Undo send for that message. */
  undos?: ReadonlyMap<string, UndoState>;
  /** Takes the message out of the queue and puts its text and files back in the box. */
  onUndo: (message: WaitingMessage) => void;
  /** Stops the current reply and sends this message next. Messages in `unsent` don't offer it. */
  onSendNow: (message: WaitingMessage) => void;
  /** Local previews in attachment order, available in the window that attached the files. */
  pictures?: (key: string) => readonly (string | undefined)[];
  /** Loads the full text for Copy message when the bubble shows only a preview. */
  loadText: (message: WaitingMessage) => Promise<string>;
};

/** Each link below a waiting message needs a touch area of at least 44px × 44px. */
function LineLink({
  disabled = false,
  onClick,
  children,
}: {
  disabled?: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <>
      <span aria-hidden>·</span>
      <button
        type="button"
        // Keep keyboard focus on the link while the server processes Undo.
        aria-disabled={disabled || undefined}
        // Extend most of the touch area below the link to avoid the bubble.
        className="text-link focus-visible:ring-ring rounded-control-sm relative underline-offset-4 outline-none after:absolute after:-top-1 after:-bottom-6 after:left-1/2 after:w-full after:min-w-11 after:-translate-x-1/2 hover:underline focus-visible:ring-(length:--focus-ring-width) aria-disabled:opacity-(--opacity-dimmed-control)"
        onClick={() => {
          if (!disabled) onClick();
        }}
      >
        {children}
      </button>
    </>
  );
}

/** Shows waiting messages in queue order at the end of the timeline. */
export function WaitingMessages({ messages, unsent, undos, ...actions }: WaitingMessagesProps) {
  return messages.map((message) => (
    <WaitingBubble
      key={message.key}
      message={message}
      unsent={unsent?.has(message.key) ?? false}
      undo={undos?.get(message.key)}
      {...actions}
    />
  ));
}

function WaitingBubble({
  message,
  unsent,
  undo,
  onUndo,
  onSendNow,
  pictures,
  loadText,
}: { message: WaitingMessage; unsent: boolean; undo: UndoState | undefined } & Omit<
  WaitingMessagesProps,
  "messages" | "unsent" | "undos"
>) {
  const row = useRef<HTMLDivElement>(null);
  const selects = useRef(false);
  // A new object reruns the selection effect even if some text is still selected.
  const [selected, setSelected] = useState<object | null>(null);
  const failure = undo?.failure ?? null;
  const undoing = undo !== undefined && undo.failure === null;
  const text = message.cut ? `${message.text}…` : message.text;
  const own = pictures?.(message.key);
  const files = message.files?.map((file, place) => ({ ...file, picture: own?.[place] }));
  const spoken = [text, ...(files ?? []).map(({ name }) => name)].filter((part) => part !== "");
  const canCopy =
    text !== "" &&
    "clipboard" in navigator &&
    (!message.cut || typeof ClipboardItem !== "undefined");

  // Wait for the row to allow touch selection before selecting the bubble text.
  // When the selection clears, restore the press-and-hold menu on touch screens.
  useLayoutEffect(() => {
    if (selected === null) return;
    row.current?.focus({ preventScroll: true });
    const bubble = row.current?.querySelector("[data-message-text]");
    if (bubble) document.getSelection()?.selectAllChildren(bubble);
    const onChange = () => {
      if (document.getSelection()?.isCollapsed !== false) setSelected(null);
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [selected]);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={row}
          data-below-reply=""
          data-waiting-key={message.key}
          // Let keyboard users focus the message before pressing Shift+F10 or the Menu key.
          tabIndex={0}
          role="group"
          aria-label={`Waiting message, ${spoken.join(", ")}`}
          className={`focus-visible:ring-ring rounded-multiline ml-auto flex max-w-[82%] flex-col items-end gap-1 outline-none focus-visible:ring-(length:--focus-ring-width) max-sm:max-w-[88%] ${
            selected ? "" : "pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
          }`}
        >
          <MessageBubble text={text} files={files} className={FULL_WIDTH} />
          {/* For a refused message, show the reason instead of the waiting status. */}
          {unsent && failure !== null ? null : (
            <p className="text-ui-sm text-muted-foreground flex items-center gap-1.5 pr-1">
              <UiIcon icon="ui.chats.waiting" size={14} />
              {unsent ? "Waiting to send: no connection" : "Waiting"}
              <LineLink disabled={undoing} onClick={() => onUndo(message)}>
                Undo
              </LineLink>
              {unsent ? null : <LineLink onClick={() => onSendNow(message)}>Send now</LineLink>}
            </p>
          )}
          {failure !== null ? (
            <p role="alert" className="text-ui-sm text-destructive-text pr-1 text-end">
              {failure}
            </p>
          ) : null}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          if (!selects.current) return;
          // Restoring focus can clear the selection. Focus the row before selecting its text.
          selects.current = false;
          event.preventDefault();
          setSelected({});
        }}
      >
        <ContextMenuItem disabled={undoing} onSelect={() => onUndo(message)}>
          Undo send
        </ContextMenuItem>
        {canCopy ? (
          <ContextMenuItem
            onSelect={() => {
              // Leave the message in place if loading the text or writing to the clipboard fails.
              writeClipboard(message.cut ? () => loadText(message) : message.text).catch(() => {});
            }}
          >
            Copy message
          </ContextMenuItem>
        ) : null}
        {text !== "" ? (
          <ContextMenuItem
            onSelect={() => {
              selects.current = true;
            }}
          >
            Select text
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
