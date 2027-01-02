import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { useAppWindow } from "../app-window";
import { isCommandShortcut } from "../keyboard-shortcuts";
import { isMacPlatform } from "../use-show-hidden";
import { Problem } from "./Problem";

/**
 * Edit a property name or value in place. Long text wraps. Enter or leaving the field submits the
 * edit. Escape cancels it. Errors appear below the field. For multiline values, Shift+Enter adds a
 * line.
 */
export function PropertyInput({
  label,
  value,
  error,
  busy = false,
  inputMode,
  focus = true,
  className,
  errorClassName,
  inputRef,
  onChange,
  onSend,
  onCancel,
}: {
  label: string;
  value: string;
  error: string | null;
  busy?: boolean;
  inputMode?: HTMLAttributes<HTMLElement>["inputMode"];
  /** Focus the input when it opens unless a failed save reopened it. */
  focus?: boolean;
  className?: string;
  errorClassName?: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  onChange(value: string): void;
  /** Set `left` when focus leaves the field, and clear it when Enter submits the edit. */
  onSend(left: boolean): void;
  onCancel(): void;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? own;
  const appWindow = useAppWindow();
  const errorId = useId();
  const [hasLines] = useState(() => value.includes("\n"));
  const takesFocus = useRef(focus);
  useEffect(() => {
    const element = field.current;
    if (!element || !takesFocus.current) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [field]);
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [field, value]);
  return (
    <>
      <textarea
        ref={field}
        rows={1}
        aria-label={label}
        value={value}
        readOnly={busy}
        aria-busy={busy || undefined}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        autoComplete="off"
        inputMode={inputMode}
        className={cn(
          "ring-ring rounded-choice-preview block w-full min-w-0 resize-none overflow-hidden bg-transparent px-2 py-1.75 leading-5 ring-(length:--focus-ring-width) outline-none ring-inset max-sm:py-2.5",
          className,
        )}
        // Preserve line breaks in multiline values. For single-line values, replace pasted line
        // breaks with spaces.
        onChange={({ target }) =>
          onChange(hasLines ? target.value : target.value.replace(/\s*[\r\n]+\s*/gu, " "))
        }
        onKeyDown={(event) => {
          // Let the page handle Ctrl/Cmd+F. The browser handles it if the page text hasn't loaded.
          if (isCommandShortcut(event.nativeEvent, "source.search", isMacPlatform(), appWindow)) {
            return;
          }
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !(hasLines && event.shiftKey)) {
            event.preventDefault();
            // Ignore the repeats of the Enter that opened the field.
            if (!busy && !event.repeat) onSend(false);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        // Switching windows leaves the edit open.
        onBlur={() => {
          if (!busy && document.hasFocus()) onSend(true);
        }}
      />
      {error === null ? null : (
        <div className={cn("pt-1.5 pb-1", errorClassName)}>
          <Problem id={errorId} message={error} />
        </div>
      )}
    </>
  );
}
