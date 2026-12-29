import { useId, type FormEvent } from "react";
import {
  Button,
  Input,
  Label,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useOnScreenKeyboardHeight,
  useOnScreenKeyboardTop,
} from "@nido/ui";
import { aboveKeyboard } from "../above-keyboard";
import { InlineCodeText } from "../InlineCodeText";
import { PlacePicker } from "./PlacePicker";
import type { PlaceSearch } from "./use-place-search";
import type { SeenPath } from "@/api/readings";

/**
 * Focus the selected folder on open. On close, restore focus to `returnFocus` unless another dialog
 * has focus. Enter in either field activates Move. On phones the dialog fills the space above the
 * keyboard.
 */
export function MoveDialogContent({
  name,
  onNameChange,
  folder,
  onFolderChange,
  search,
  canPick,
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
  search: PlaceSearch;
  /** Whether the item can go in the folder at `path`. */
  canPick(path: string): boolean;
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
        <div className="flex flex-col gap-2 max-sm:min-h-48 max-sm:flex-1">
          <Label id={destinationId}>Destination</Label>
          <PlacePicker
            search={search}
            selected={folder}
            onSelect={onFolderChange}
            canPick={canPick}
            labelledBy={destinationId}
          />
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
            <p id={fieldErrorId} role="alert" className="text-destructive-text text-dialog">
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
