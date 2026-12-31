import { useId, type FormEvent, type ReactNode } from "react";
import {
  Button,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useOnScreenKeyboardHeight,
  useOnScreenKeyboardTop,
} from "@nido/ui";
import { aboveKeyboard } from "../above-keyboard";

/**
 * Shared layout for Move and Move to. Enter submits the form. On phones the dialog fills the space
 * above the keyboard. Restore focus to `returnFocus` on close unless another dialog has focus.
 */
export function MoveDialogFrame({
  title,
  titleId,
  canMove,
  onMove,
  returnFocus,
  onClosed,
  children,
}: {
  title: string;
  titleId?: string;
  /** Whether Move can be pressed. */
  canMove: boolean;
  onMove(): void;
  returnFocus: HTMLElement | null;
  /** Called once the dialog has finished closing. */
  onClosed?: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  const keyboardHeight = useOnScreenKeyboardHeight();
  const keyboardTop = useOnScreenKeyboardTop();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canMove) onMove();
  };

  return (
    <DialogContent
      aria-describedby={undefined}
      className="max-sm:h-app grid max-h-[calc(100%-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] max-sm:top-(--keyboard-top) max-sm:max-h-[calc(100%-var(--keyboard-height)-var(--keyboard-top))] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0"
      style={aboveKeyboard(keyboardHeight, keyboardTop)}
      onOpenAutoFocus={(event) => {
        // The selected folder takes focus once it appears.
        event.preventDefault();
        (event.currentTarget as HTMLElement | null)?.focus();
      }}
      onCloseAutoFocus={(event) => {
        onClosed?.();
        // Leave focus in any dialog that opened during close, such as a name conflict prompt.
        if (document.activeElement?.closest('[role="dialog"]')) {
          event.preventDefault();
          return;
        }
        // The menu that opened the dialog is gone, so focus goes back to what opened the menu.
        if (!returnFocus?.isConnected) return;
        event.preventDefault();
        returnFocus.focus();
      }}
    >
      <DialogHeader>
        <DialogTitle id={titleId}>{title}</DialogTitle>
      </DialogHeader>
      <form
        id={formId}
        onSubmit={submit}
        className="-mx-6 flex min-h-0 flex-col gap-4 overflow-y-auto px-6 py-1"
      >
        {children}
      </form>
      <DialogFooter>
        <Button type="submit" form={formId} disabled={!canMove}>
          Move
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
