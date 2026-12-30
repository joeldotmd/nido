import type { IconRoleId } from "@nido/core/icon-roles";
import { Popover, UiIcon } from "@nido/ui";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type HTMLInputTypeAttribute,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { InlineCodeText } from "../InlineCodeText";
import { Problem } from "../properties/Problem";

const INPUT =
  "ring-ring bg-canvas absolute inset-0 w-full min-w-0 scroll-ml-43 px-2.5 ring-(length:--focus-ring-width) outline-none ring-inset sm:scroll-ml-55";

/**
 * Enter or leaving the cell submits the edit. Escape cancels it. Errors appear below the cell. If
 * the text already spans several lines, Shift+Enter adds a line.
 */
export function CellInput({
  label,
  value,
  error,
  type = "text",
  icon,
  busy = false,
  focus = true,
  onChange,
  onSend,
  onCancel,
}: {
  label: string;
  value: string;
  error: string | null;
  type?: HTMLInputTypeAttribute;
  /** A property's kind, for its name in a column's header. */
  icon?: IconRoleId;
  busy?: boolean;
  /** Whether to take focus as it opens; not when a refused save opens it again. */
  focus?: boolean;
  /**
   * Set `unfinished` for a partial date. The browser reports an empty value for both partial and
   * cleared dates.
   */
  onChange(value: string, unfinished: boolean): void;
  /** Set `left` when focus leaves the input and `unfinished` when the date is incomplete. */
  onSend(left: boolean, unfinished: boolean): void;
  onCancel(): void;
}) {
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  // Use a textarea for multiline values because a single-line input strips line breaks.
  const [hasLines] = useState(() => value.includes("\n"));
  const errorId = useId();
  const takesFocus = useRef(focus);
  useEffect(() => {
    if (takesFocus.current) input.current?.focus();
  }, []);
  const unfinished = useRef(false);
  const report = ({ value: typed, validity }: HTMLInputElement | HTMLTextAreaElement) => {
    unfinished.current = validity.badInput;
    onChange(typed, validity.badInput);
  };
  const props = {
    ref: input,
    "aria-label": label,
    value,
    readOnly: busy,
    "aria-busy": busy || undefined,
    "aria-invalid": error !== null,
    "aria-describedby": error === null ? undefined : errorId,
    autoComplete: "off",
    onChange: ({ target }: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => report(target),
    // Check validity on keyup. The browser reports an empty value for both partial and cleared
    // dates, so switching between them may not fire a change event.
    onKeyUp: ({ currentTarget }: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (currentTarget.validity.badInput !== unfinished.current) report(currentTarget);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter" && !(hasLines && event.shiftKey)) {
        event.preventDefault();
        if (!busy) onSend(false, event.currentTarget.validity.badInput);
      } else if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    },
    // Switching windows leaves the edit open.
    onBlur: ({ currentTarget }: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!busy && document.hasFocus()) onSend(true, currentTarget.validity.badInput);
    },
  };
  return (
    <>
      {hasLines ? (
        <textarea
          {...props}
          rows={1}
          className={cn(INPUT, "h-full resize-none leading-(--control-height) whitespace-pre")}
        />
      ) : (
        <input
          {...props}
          type={type}
          className={cn(
            INPUT,
            // Keeps "+" in view beside a new column.
            icon && "text-foreground scroll-mr-11 pl-7.75",
          )}
        />
      )}
      {icon ? (
        <UiIcon icon={icon} size={15} className="absolute top-1/2 left-2.5 -translate-y-1/2" />
      ) : null}
      {error === null ? null : (
        <CellProblem id={errorId} anchor={input} message={error} header={icon !== undefined} />
      )}
    </>
  );
}

/**
 * Why a cell's text wasn't saved, under its input. In a popover, since the table scrolls sideways
 * and would cut it off. Focus stays where it is.
 */
function CellProblem({
  id,
  anchor,
  message,
  header,
}: {
  id: string;
  anchor: RefObject<HTMLElement | null>;
  message: string;
  /** In a column's header: as a property's own problem looks, from the column's right edge. */
  header: boolean;
}) {
  const focused = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  return (
    <Popover
      id={id}
      role="alert"
      anchor={anchor}
      // The input closes it: with another edit, Escape, or a save that works.
      onClose={() => undefined}
      sideOffset={4}
      initialFocus={focused}
      align={header ? "end" : undefined}
      className={
        header
          ? "rounded-chip max-w-72 border-0 bg-transparent p-0 shadow-none"
          : "text-destructive-text border-destructive text-ui-sm rounded-notice max-w-72 border px-2.5 py-1.5"
      }
    >
      {header ? <Problem message={message} /> : <InlineCodeText message={message} />}
    </Popover>
  );
}
