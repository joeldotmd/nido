import { useState, type ReactNode } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@nido/ui";

/** The delete button uses the dialog title unless `action` supplies a different label. */
export type DeleteDialogQuestion = {
  title: string;
  action?: string;
  text: ReactNode;
  /** An element, or a function that finds it as the question closes. */
  returnFocus?: HTMLElement | null | (() => HTMLElement | null | undefined);
};

/**
 * Asks before a permanent delete. Cancel has first focus, so a stray Enter deletes nothing, and
 * closing it any other way is Cancel. It keeps showing the question while it closes. Focus then
 * goes back to the question's `returnFocus` if that's still on the page, because the menu that
 * chose Delete is gone by then.
 */
export function DeleteDialog({
  question,
  onConfirm,
  onCancel,
}: {
  question: DeleteDialogQuestion | null;
  onConfirm(): void;
  onCancel(): void;
}) {
  const [last, setLast] = useState(question);
  if (question && question !== last) setLast(question);
  const shown = question ?? last;
  return (
    <Dialog
      open={question !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          const given = shown?.returnFocus;
          const returnFocus = typeof given === "function" ? given() : given;
          if (!returnFocus?.isConnected) return;
          event.preventDefault();
          returnFocus.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{shown?.title}</DialogTitle>
          <DialogDescription className="break-words">{shown?.text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="destructive" onClick={onConfirm}>
            {shown?.action ?? shown?.title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
