import { useId } from "react";
import { Input, Label } from "@nido/ui";
import { InlineCodeText } from "../InlineCodeText";
import { MoveDialogFrame } from "./MoveDialogFrame";
import { PlacePicker } from "./PlacePicker";
import type { PlaceSearch } from "./use-place-search";
import type { SeenPath } from "@/api/readings";

/**
 * The Move dialog's fields in the frame it shares (`MoveDialogFrame`). Focus the selected folder on
 * open. Enter in either field activates Move.
 */
export function MoveDialogContent({
  name,
  onNameChange,
  folder,
  onFolderChange,
  search,
  canPick,
  fieldError = null,
  canMove,
  onMove,
  returnFocus,
  onClosed,
}: {
  /**
   * Omit the name field and its handler when moving several items. Each move starts with the item’s
   * current name.
   */
  name?: string;
  onNameChange?(name: string): void;
  /** The picked folder, from the Nest's top. */
  folder: string;
  onFolderChange(folder: SeenPath): void;
  search: PlaceSearch;
  /** Whether the item can go in the folder at `path`. */
  canPick(path: string): boolean;
  /** A sentence about the name itself, such as a name with a `/`. */
  fieldError?: string | null;
  /** Whether Move can be pressed: the name or folder changed, and the name can be used. */
  canMove: boolean;
  onMove(): void;
  returnFocus: HTMLElement | null;
  /** Called once the dialog has finished closing. */
  onClosed?: () => void;
}) {
  const destinationId = useId();
  const fieldId = useId();
  const fieldErrorId = useId();

  return (
    <MoveDialogFrame
      title="Move"
      canMove={canMove}
      onMove={onMove}
      returnFocus={returnFocus}
      onClosed={onClosed}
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
      {name === undefined ? null : (
        <div className="flex flex-col gap-2">
          <Label htmlFor={fieldId}>Name</Label>
          <Input
            id={fieldId}
            value={name}
            onChange={(event) => onNameChange?.(event.target.value)}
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
      )}
    </MoveDialogFrame>
  );
}
