import { useId, type FormEvent } from "react";
import {
  Button,
  Input,
  Label,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { FolderPicker } from "./FolderPicker";
import type { SeenPath } from "@/api/readings";

/**
 * Opens with the picked folder focused, and gives focus back to `returnFocus` when it closes,
 * unless another dialog has taken it. Pressing Enter in the Name field presses Move.
 */
export function MoveDialogContent({
  name,
  onNameChange,
  folder,
  onFolderChange,
  fieldError,
  canMove,
  onMove,
  returnFocus,
  onClosed,
}: {
  name: string;
  onNameChange(name: string): void;
  /** The picked folder, from the Nest's top. */
  folder: string;
  onFolderChange(folder: SeenPath): void;
  /** A sentence about the name itself, such as a name with a `/`. */
  fieldError: string | null;
  /** Whether Move can be pressed: the name or folder changed, and the name can be used. */
  canMove: boolean;
  onMove(): void;
  returnFocus: HTMLElement | null;
  /** Called once the dialog has finished closing. */
  onClosed?: () => void;
}) {
  const formId = useId();
  const destinationId = useId();
  const fieldId = useId();
  const fieldErrorId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canMove) onMove();
  };

  return (
    <DialogContent
      aria-describedby={undefined}
      className="grid max-h-[calc(100%-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]"
      onOpenAutoFocus={(event) => {
        // The picked folder takes it from here once it shows.
        event.preventDefault();
        (event.currentTarget as HTMLElement | null)?.focus();
      }}
      onCloseAutoFocus={(event) => {
        onClosed?.();
        // A dialog opened as this one closed, such as the question when the name is taken, keeps
        // its focus.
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
        <DialogTitle>Move</DialogTitle>
      </DialogHeader>
      <form
        id={formId}
        onSubmit={submit}
        className="-mx-6 flex min-h-0 flex-col gap-4 overflow-y-auto px-6 py-1"
      >
        <div className="flex flex-col gap-2">
          <Label id={destinationId}>Destination</Label>
          <FolderPicker selected={folder} onSelect={onFolderChange} labelledBy={destinationId} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={fieldId}>Name</Label>
          <Input
            id={fieldId}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={fieldError !== null}
            aria-describedby={fieldError === null ? undefined : fieldErrorId}
          />
          {fieldError === null ? null : (
            <p id={fieldErrorId} role="alert" className="text-destructive-text text-ui-sm">
              <InlineCodeText message={fieldError} />
            </p>
          )}
        </div>
      </form>
      <DialogFooter>
        <Button type="submit" form={formId} disabled={!canMove}>
          Move
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
