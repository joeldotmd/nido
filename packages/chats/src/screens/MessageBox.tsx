import {
  Button,
  takesTyping,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UiIcon,
} from "@nido/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { keyboardOverlay, overlayKeyboard } from "../client";

/** Why a send failed, in the server's or the app's own words. */
const reasonOf = (error: unknown) =>
  error instanceof Error && error.message !== "" ? error.message : "Something went wrong.";

/**
 * The box you write to the agent in, at the bottom of a chat: a plain rounded field that grows with
 * its text to about eight lines, then scrolls, with a round Send button inside on the right, filled
 * like Stop and dimmed while the box is empty. Enter sends and Shift+Enter starts a new line. While
 * the agent works (`working`) the button is Stop, a square, whose tooltip names `stopShortcut`;
 * Enter still sends, and the server queues the message after the turn. A sent message leaves the
 * box; one that fails stays in it, with "Unable to send" and the reason under the box until a send
 * works. While `canSend` is false, as before a new chat has a folder, Send stays off and Enter
 * doesn't send. On a phone, the keyboard opens over the page while the box has focus, and the box
 * moves up to sit right above it, so the tabs and the conversation stay where they are. It goes back
 * to the bottom when the keyboard closes, however it closes.
 */
export function MessageBox({
  placeholder,
  working,
  stopShortcut,
  canSend = true,
  onSend,
  onStop,
  ref,
}: {
  placeholder: string;
  working: boolean;
  canSend?: boolean;
  stopShortcut?: string;
  /** Sends the text; it rejects with the reason when the send fails. */
  onSend(text: string): Promise<unknown>;
  onStop(): void;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const [text, setText] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  // One send at a time, so a held Enter or a double click doesn't send twice.
  const sending = useRef(false);
  const empty = text.trim() === "";
  const failureId = useId();
  // The keyboard covers the page only while the box has focus, so other fields keep the browser's
  // own keyboard handling, and the box sits above it by the height the keyboard reports.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [overlay] = useState(() => keyboardOverlay(overlayKeyboard(), setKeyboardHeight));
  useEffect(() => () => overlay.dispose(), [overlay]);

  const send = () => {
    if (empty || !canSend || sending.current) return;
    sending.current = true;
    const sent = text;
    onSend(sent).then(
      () => {
        sending.current = false;
        setFailure(null);
        // What was typed while it was on its way stays.
        setText((now) => (now === sent ? "" : now));
      },
      (error: unknown) => {
        sending.current = false;
        setFailure(reasonOf(error));
      },
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // A key that picks a word in an input method's list isn't a send.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    // The keyboard's height, while it covers the page, keeps the box above it.
    <div
      className="flex flex-col gap-1.5"
      style={keyboardHeight > 0 ? { paddingBottom: keyboardHeight } : undefined}
    >
      <div className="relative">
        <Textarea
          ref={ref}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => overlay.focus()}
          onBlur={(event) =>
            overlay.blur(
              takesTyping(event.relatedTarget instanceof Element ? event.relatedTarget : null),
            )
          }
          placeholder={placeholder}
          aria-label={placeholder}
          aria-invalid={failure !== null || undefined}
          aria-describedby={failure !== null ? failureId : undefined}
          rows={1}
          // One line to start, eight at most, then it scrolls; the right padding keeps the text off
          // the button.
          className="rounded-field max-h-[calc(8lh+2*var(--multiline-padding-y))] min-h-0 resize-none pr-12"
        />
        <div className="absolute right-1.5 bottom-1.5">
          {working ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" className="rounded-full" aria-label="Stop" onClick={onStop}>
                  <UiIcon icon="ui.chats.stop" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={7}>
                <span className="flex items-baseline gap-3">
                  <span className="font-medium">Stop</span>
                  {stopShortcut ? (
                    <kbd className="text-background/75 font-sans">{stopShortcut}</kbd>
                  ) : null}
                </span>
              </TooltipContent>
            </Tooltip>
          ) : (
            <Button
              size="icon-sm"
              // Off, it keeps Stop's filled circle, dimmed, rather than the muted fill that matches
              // the field and leaves only the arrow.
              className="disabled:bg-primary disabled:text-primary-foreground rounded-full disabled:opacity-50"
              aria-label="Send"
              disabled={empty || !canSend}
              onClick={send}
            >
              <UiIcon icon="ui.chats.send" />
            </Button>
          )}
        </div>
      </div>
      {failure !== null ? (
        <p id={failureId} role="alert" className="text-ui-sm text-destructive-text px-3">
          Unable to send: {failure}
        </p>
      ) : null}
    </div>
  );
}
