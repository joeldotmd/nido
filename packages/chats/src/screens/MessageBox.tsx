import {
  Button,
  cn,
  KEYBOARD_MIN_HEIGHT,
  takesTyping,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UiIcon,
  useGlassTheme,
  useOnScreenKeyboard,
  useOnScreenKeyboardHeight,
} from "@nido/ui";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { joinWords, keyboardOverlay, overlayKeyboard } from "../client";
import { DictateButton, DictatingBox, dictationProblemLines, type BoxDictation } from "./Dictation";
import { DictationInstallCard, doubleClickMs } from "./DictationInstall";

/** Why a send failed, in the server's or the app's own words. */
const reasonOf = (error: unknown) =>
  error instanceof Error && error.message !== "" ? error.message : "Something went wrong.";

/**
 * Reserve 7rem for the rows at the top and subtract the height of the keyboard (`covered`).
 * After allowing for controls and padding, leave room for at least two lines of text.
 */
function phoneTextLimit(covered: number): CSSProperties {
  const variables: Record<`--${string}`, string> = {
    "--phone-text-max": `max(2lh, min(50dvh, 100dvh - ${covered}px - 7rem) - var(--control-height) - 1.25rem)`,
  };
  return variables;
}

/** Match the height of a single line to the buttons so the text stays vertically aligned. */
const fieldClassName =
  "text-field max-h-[calc(7lh+var(--control-height))] min-w-0 px-2.5 py-[calc((var(--control-height)-1lh)/2)] max-sm:max-h-(--phone-text-max)";

/**
 * The page owns the draft. Pass its text in `text` and update it through `onTextChange`.
 * The box starts on one row. Focusing the text field, entering text, or setting `hasFiles`
 * moves the controls below the field.
 * An empty box stays expanded while a menu opened from a slot has focus or when only
 * the browser window loses focus.
 *
 * To leave a slot empty, omit the prop or pass `null` because a component that renders
 * nothing can still take up space.
 *
 * On phones and whenever an on-screen keyboard is open, the box grows to about half the
 * screen or the space available above the keyboard, whichever is smaller. Otherwise, the
 * field grows to eight lines. At either limit, the text scrolls.
 *
 * With the on-screen keyboard open, Enter starts a new line. Tap Send to send the message.
 * On a hardware keyboard, Enter sends and Shift+Enter starts a new line.
 *
 * When the agent is working and dictation is off, an empty box shows Stop and hides Send.
 * Text or a file makes Send appear to the right of Stop. Send and Enter on a hardware
 * keyboard both queue the message.
 *
 * During dictation, the draft and the words so far replace the field. Words that can still
 * change appear dimmed. The dictation controls replace the usual buttons, including Stop
 * for the agent. Its keyboard shortcut still works.
 * Stop dictating keeps the words in the draft. Discard dictation restores the original draft.
 * If transcription takes over 1s and no words are dimmed, three gray dots appear.
 * You can tap Send at any time during dictation, even after you stop dictating or
 * the microphone disconnects. A spinner replaces the arrow until the last words arrive.
 * If there's no text and no file to send, nothing is sent. Otherwise, Chats sends the
 * message once and clears the disconnect notice on success. Discard dictation cancels
 * the send while you wait. If transcription fails, the box keeps the text and shows why
 * nothing was sent.
 *
 * Setting `canSend` to false blocks both ways to send.
 * If sending fails, the error stays below the box until a send succeeds.
 *
 * On phones that support keyboard overlays, the box moves above the keyboard so the tabs
 * and conversation stay in place.
 */
export function MessageBox({
  text,
  onTextChange,
  placeholder,
  working,
  stopShortcut,
  canSend = true,
  hasFiles = false,
  canSendWithoutText = hasFiles,
  dropTarget = false,
  leading,
  above,
  picker,
  dictation = null,
  pickerError = null,
  notice = null,
  glass = false,
  onSend,
  onStop,
  ref,
}: {
  text: string;
  onTextChange(text: string): void;
  placeholder: string;
  working: boolean;
  canSend?: boolean;
  /** Keeps the box expanded even if none of the files can be sent. */
  hasFiles?: boolean;
  /** Defaults to `hasFiles`. Pass `false` if none of the attached files can be sent. */
  canSendWithoutText?: boolean;
  /** Highlights the box while files are dragged over the chat. */
  dropTarget?: boolean;
  /** Appears before the field on one row and at the left of the controls on two rows. */
  leading?: ReactNode;
  /** Content above the text field, such as a file preview. */
  above?: ReactNode;
  /** Appears only when the box expands, on the left of the bottom row after any `leading` control. */
  picker?: ReactNode;
  /** Show why a model or mode change failed unless a send or dictation error takes precedence. */
  pickerError?: unknown;
  /** The warning stays below the box even when it collapses to one row. */
  notice?: string | null;
  /** True when a conversation scrolls behind the box. */
  glass?: boolean;
  /** Pass null to hide Dictate when the Home cannot run speech models. */
  dictation?: BoxDictation | null;
  stopShortcut?: string;
  /** Send the current draft. Reject with an Error to show its message below the box. */
  onSend(): Promise<unknown>;
  onStop(): void;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const [failure, setFailure] = useState<string | null>(null);
  // One send at a time, so a held Enter or a double click doesn't send twice.
  const sending = useRef(false);
  // When the box empties, Stop moves under the pointer and can catch the second click.
  const sendClickedAt = useRef(-Infinity);
  const empty = text.trim() === "" && !hasFiles;
  const sendOff = !canSend || (text.trim() === "" && !canSendWithoutText);
  const surface = useGlassTheme(glass);
  const failureId = useId();
  const noticeId = useId();
  // The field requests an overlay on focus so other fields keep the browser's
  // own keyboard handling, and the box sits above it by the height the keyboard reports.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [overlay] = useState(() => keyboardOverlay(overlayKeyboard(), setKeyboardHeight));
  useEffect(() => () => overlay.dispose(), [overlay]);
  // An overlay leaves the visual viewport unchanged, so use the reported height too.
  // The same minimum keeps a short toolbar from counting as an on-screen keyboard.
  const shortened = useOnScreenKeyboard();
  const onScreenKeyboard = shortened || keyboardHeight >= KEYBOARD_MIN_HEIGHT;
  const covered = Math.max(useOnScreenKeyboardHeight(), keyboardHeight);

  // Only the text field triggers expansion on focus. Expanding when a button gets focus
  // could move it out from under the pointer mid-click.
  const [inUse, setInUse] = useState(false);
  const tall = inUse || text !== "" || hasFiles;
  const frame = useRef<HTMLDivElement>(null);
  // A menu opened from a slot renders outside the box in the DOM. React still bubbles
  // its focus and blur events to the box, so we can track focus in both places.
  const inside = useRef(false);
  useEffect(() => {
    // Disabling or removing a focused button can leave the box without a blur event.
    const focused = document.activeElement;
    const lost =
      focused === null ||
      focused === document.body ||
      focused === frame.current ||
      focused.matches(":disabled");
    if (lost || !inside.current) setInUse(false);
  }, [working, sendOff]);
  // Pressing outside the box can move focus before the mouse button is released.
  // Wait for release so the target above the box stays under the pointer through the click.
  const pressed = useRef(false);
  const left = useRef(false);
  useEffect(() => {
    if (!inUse) return;
    const onPress = () => {
      pressed.current = true;
    };
    const onRelease = () => {
      pressed.current = false;
      if (!left.current) return;
      left.current = false;
      // Let the click after mouseup finish before checking focus.
      setTimeout(() => {
        if (!inside.current) setInUse(false);
      });
    };
    window.addEventListener("mousedown", onPress, true);
    window.addEventListener("mouseup", onRelease, true);
    window.addEventListener("dragend", onRelease, true);
    return () => {
      pressed.current = false;
      left.current = false;
      window.removeEventListener("mousedown", onPress, true);
      window.removeEventListener("mouseup", onRelease, true);
      window.removeEventListener("dragend", onRelease, true);
    };
  }, [inUse]);

  const dictating = dictation !== null && dictation.state.phase !== "idle";
  const [dictated, setDictated] = useState(false);
  const installId = useId();
  const [openedByKey, setOpenedByKey] = useState(false);
  // Dictate and Stop dictating appear in the same spot. Without a delay, a double-click
  // would undo itself.
  const switchedAt = useRef(-Infinity);
  const wasDictating = useRef(false);
  const [sendWaits, setSendWaits] = useState(false);
  useEffect(() => {
    if (wasDictating.current === dictating) return;
    wasDictating.current = dictating;
    switchedAt.current = performance.now();
    if (dictating) return setDictated(true);
    setSendWaits(false);
    // On touch screens, return focus to Dictate so the keyboard stays closed.
    if (document.activeElement !== document.body) return;
    const next = window.matchMedia("(pointer: fine)").matches ? "textarea" : "[data-dictate]";
    frame.current?.querySelector<HTMLElement>(next)?.focus();
  }, [dictating]);
  const settled = () => performance.now() - switchedAt.current > doubleClickMs;
  const dictationProblem = dictation?.state.problem ?? null;
  // Hide this error after a successful send. A new error can have the same message.
  const [pastProblem, setPastProblem] = useState<typeof dictationProblem>(null);
  // A problem can appear after you tap Send, so read the latest one when the send succeeds.
  const latestProblem = useRef(dictationProblem);
  useLayoutEffect(() => {
    latestProblem.current = dictationProblem;
  }, [dictationProblem]);
  const dictationLines =
    dictationProblem === null || dictationProblem === pastProblem
      ? null
      : dictationProblemLines(dictationProblem);

  const problem = pickerError ?? dictation?.models?.error ?? null;

  const send = () => {
    if (!sendOff) deliver();
  };
  const sendDictated = (box: BoxDictation) => {
    sendClickedAt.current = performance.now();
    if (sendWaits) return;
    setSendWaits(true);
    void box.finish().then((said) => {
      if (said === null) return setSendWaits(false);
      if (joinWords(text, said).trim() !== "" || canSendWithoutText) deliver();
    });
  };
  const deliver = () => {
    if (sending.current) return;
    sending.current = true;
    onSend().then(
      () => {
        sending.current = false;
        setFailure(null);
        setPastProblem(latestProblem.current);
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
    // On-screen keyboards rarely offer an easy way to press Shift+Enter.
    if (onScreenKeyboard) return;
    event.preventDefault();
    // Choosing a model or mode can return focus here while Enter is still down.
    if (event.repeat) return;
    send();
  };

  return (
    // The keyboard's height, while it covers the page, keeps the box above it.
    <div
      className="flex flex-col gap-1.5"
      style={keyboardHeight > 0 ? { paddingBottom: keyboardHeight } : undefined}
    >
      {!dictating && dictation?.install ? (
        <DictationInstallCard
          id={installId}
          focusButton={openedByKey}
          install={dictation.install}
          onFocusLost={() => frame.current?.querySelector<HTMLElement>("[data-dictate]")?.focus()}
        />
      ) : null}
      <div
        {...surface}
        ref={frame}
        data-message-box=""
        // Let the frame take focus when the browser doesn't focus a clicked button.
        tabIndex={-1}
        onFocus={() => {
          inside.current = true;
        }}
        onBlur={(event) => {
          // When only the window loses focus, the same element stays active.
          if (event.target === document.activeElement) return;
          inside.current = false;
          if (pressed.current) {
            left.current = true;
            return;
          }
          // Wait for the next focus event in case focus moves to a menu or back to the box.
          setTimeout(() => {
            if (!inside.current) setInUse(false);
          });
        }}
        onClickCapture={(event) => {
          // After Discard dictation or Stop dictating, the second click of a double-click
          // can land on the control that takes its place.
          if (event.detail > 1 && !settled()) event.stopPropagation();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            event.currentTarget.querySelector("textarea")?.focus();
          }
        }}
        className={cn(
          surface.className,
          "nido-motion-fast rounded-message-box flex flex-wrap items-center gap-1.5 border-(length:--control-border-width) border-(--field-edge) p-1.5 transition-[color,box-shadow,background-color] outline-none",
          glass ? "nido-message-glass" : "bg-(--field-fill) shadow-(--field-shadow)",
          !dictating && "cursor-text",
          failure === null
            ? "has-[textarea:focus-visible]:border-(--field-edge-active)"
            : "border-destructive",
          dropTarget && "border-ring ring-ring/40 ring-(length:--focus-ring-width)",
        )}
      >
        {above ? <div className="w-full">{above}</div> : null}
        {dictating ? (
          <DictatingBox
            before={text}
            placeholder={placeholder}
            dictation={dictation}
            canSend={canSend}
            textClassName={fieldClassName}
            textStyle={phoneTextLimit(covered)}
            onStop={() => {
              if (settled()) void dictation.finish();
            }}
            sending={sendWaits}
            onSend={() => sendDictated(dictation)}
          />
        ) : (
          <>
            <textarea
              ref={ref}
              value={text}
              onChange={(event) => onTextChange(event.target.value)}
              onKeyDown={onKeyDown}
              onFocus={() => {
                setInUse(true);
                overlay.focus();
              }}
              onBlur={(event) =>
                overlay.blur(
                  takesTyping(event.relatedTarget instanceof Element ? event.relatedTarget : null),
                )
              }
              placeholder={placeholder}
              aria-label={placeholder}
              aria-invalid={failure !== null || undefined}
              aria-describedby={
                [failure !== null && failureId, notice !== null && noticeId]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              rows={1}
              style={phoneTextLimit(covered)}
              className={cn(
                fieldClassName,
                "placeholder:text-muted-foreground field-sizing-content resize-none bg-transparent outline-none",
                onScreenKeyboard && "max-h-(--phone-text-max)",
                tall ? "w-full" : "flex-1",
              )}
            />
            {leading || (tall && picker) ? (
              <div
                className={cn(
                  "flex items-center gap-1.5",
                  // Truncate long model names to keep Send on the same row. Let clicks in the gap
                  // reach the frame so it can focus the field.
                  tall ? "pointer-events-none min-w-0 flex-1 *:pointer-events-auto" : "-order-1",
                )}
              >
                {leading}
                {tall ? picker : null}
              </div>
            ) : null}
            <div className="ml-auto flex items-center gap-1.5">
              {dictation ? (
                <DictateButton
                  expanded={dictation.install !== null || undefined}
                  controls={dictation.install === null ? undefined : installId}
                  models={dictation.models}
                  onClick={(byKey) => {
                    setOpenedByKey(byKey);
                    if (settled()) dictation.start();
                  }}
                />
              ) : null}
              {working ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      // Give Stop a soft gray fill so Send stands out.
                      className={cn(
                        !empty &&
                          "bg-foreground/8 text-foreground hover:bg-foreground/12 active:bg-foreground/12",
                      )}
                      aria-label="Stop"
                      onClick={() => {
                        if (performance.now() - sendClickedAt.current > doubleClickMs) onStop();
                      }}
                    >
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
              ) : null}
              {working && empty ? null : (
                <Button
                  size="icon"
                  // Dim the filled circle when disabled. The default fill blends into the field
                  // and leaves only the arrow visible.
                  className="disabled:bg-primary disabled:text-primary-foreground disabled:opacity-50"
                  aria-label="Send"
                  disabled={sendOff}
                  onClick={() => {
                    sendClickedAt.current = performance.now();
                    send();
                  }}
                >
                  <UiIcon icon="ui.chats.send" />
                </Button>
              )}
            </div>
          </>
        )}
      </div>
      {dictation ? (
        <p role="status" className="sr-only">
          {dictating
            ? dictation.state.phase === "asking"
              ? ""
              : "Dictating"
            : dictated
              ? "Dictation stopped"
              : ""}
        </p>
      ) : null}
      {failure !== null ? (
        <p id={failureId} role="alert" className="text-notice text-destructive-text px-3">
          {failure}
        </p>
      ) : dictationLines !== null ? (
        <div role="alert" className="text-notice px-3">
          <p className="text-destructive-text">{dictationLines.reason}</p>
          {dictationLines.help !== null ? (
            <p className="text-muted-foreground">{dictationLines.help}</p>
          ) : null}
        </div>
      ) : problem !== null ? (
        <p role="alert" className="text-notice text-destructive-text px-3">
          {reasonOf(problem)}
        </p>
      ) : null}
      {notice !== null ? (
        <p id={noticeId} className="text-notice text-muted-foreground px-3">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
