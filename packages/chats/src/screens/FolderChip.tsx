import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  UiIcon,
} from "@nido/ui";
import { useId, useRef, useState, type FormEvent } from "react";

/** A folder's own name, the last part of its path: `shop-web` for `~/code/shop-web`. */
export function folderName(folder: string): string {
  const trimmed = folder.replace(/[\\/]+$/, "");
  return trimmed.split(/[\\/]/).at(-1) || folder;
}

/** Why a check failed, in the server's or the app's own words. */
const reasonOf = (error: unknown) =>
  error instanceof Error && error.message !== "" ? error.message : "Something went wrong.";

/**
 * The folder a new chat works in, as a small chip above its box: the folder's name, or "Choose
 * folder" while there's none. It opens a menu headed "Folder" with the folders chats worked in
 * lately, each with its path, and "Choose folder…", a dialog with one path field that `onCheck`
 * checks before the folder is taken. Once the dialog takes a folder, `afterChoose` says where focus
 * goes next; otherwise, as after Escape, focus goes back to the chip.
 */
export function FolderChip({
  folder,
  recent,
  onChange,
  onCheck,
  afterChoose,
}: {
  /** The folder, as `~/code/shop-web` or a full path; null while there's none. */
  folder: string | null;
  /** The folders chats worked in lately, the latest first, at most five. */
  recent: readonly string[];
  onChange(folder: string): void;
  /** Checks a path as typed; it resolves to the folder's name for `onChange`, or rejects with why. */
  onCheck(path: string): Promise<string>;
  /** Runs once the dialog has closed with a folder chosen, to move focus on, as to the box. */
  afterChoose?(): void;
}) {
  const [choosing, setChoosing] = useState(false);
  const chose = useRef(false);
  // Picking "Choose folder…" opens the dialog, so the closing menu mustn't take focus back.
  const opensDialog = useRef(false);
  // The menu item that opened the dialog is gone once it closes, so focus goes back to the chip.
  const chip = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={chip}
            variant="ghost"
            size="sm"
            className="text-muted-foreground max-w-64"
            aria-label={folder === null ? "Choose folder" : `Folder: ${folder}`}
          >
            <UiIcon icon="nido.container.collapsed" />
            <span className="truncate">
              {folder === null ? "Choose folder" : folderName(folder)}
            </span>
            <UiIcon icon="ui.dropdown.indicator" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-w-80"
          onCloseAutoFocus={(event) => {
            if (opensDialog.current) event.preventDefault();
            opensDialog.current = false;
          }}
        >
          {recent.length > 0 ? (
            <>
              <DropdownMenuLabel>Folder</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={folder ?? ""}
                onValueChange={(value) => {
                  if (value !== "") onChange(value);
                }}
              >
                {recent.map((each) => (
                  <DropdownMenuRadioItem key={each} value={each}>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{folderName(each)}</span>
                      <span className="text-menu-sm text-muted-foreground truncate">{each}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              opensDialog.current = true;
              setChoosing(true);
            }}
          >
            Choose folder…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        {choosing ? (
          <ChooseFolder
            onCheck={onCheck}
            onClosed={(event) => {
              const chosen = chose.current;
              chose.current = false;
              if (chosen && afterChoose !== undefined) {
                event.preventDefault();
                afterChoose();
              } else if (chip.current?.isConnected) {
                event.preventDefault();
                chip.current.focus();
              }
            }}
            onChosen={(chosen) => {
              chose.current = true;
              setChoosing(false);
              onChange(chosen);
            }}
          />
        ) : null}
      </Dialog>
    </>
  );
}

/** "Choose folder": one field for a path, checked when chosen; why it isn't a folder shows under it. */
function ChooseFolder({
  onCheck,
  onChosen,
  onClosed,
}: {
  onCheck(path: string): Promise<string>;
  onChosen(folder: string): void;
  onClosed(event: Event): void;
}) {
  const [path, setPath] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const fieldId = useId();
  const failureId = useId();

  const choose = (event: FormEvent) => {
    event.preventDefault();
    if (path.trim() === "" || checking) return;
    setChecking(true);
    onCheck(path.trim()).then(
      (folder) => {
        setChecking(false);
        onChosen(folder);
      },
      (error: unknown) => {
        setChecking(false);
        setFailure(reasonOf(error));
      },
    );
  };

  return (
    <DialogContent onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={onClosed}>
      <form onSubmit={choose} className="grid gap-(--dialog-gap)">
        <DialogHeader>
          <DialogTitle>Choose folder</DialogTitle>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={fieldId}>Path</Label>
          <Input
            id={fieldId}
            autoFocus
            value={path}
            onChange={(event) => {
              setPath(event.target.value);
              setFailure(null);
            }}
            placeholder="~/code/shop-web"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-invalid={failure !== null || undefined}
            aria-describedby={failure !== null ? failureId : undefined}
          />
          {failure !== null ? (
            <p id={failureId} role="alert" className="text-ui-sm text-destructive-text">
              {failure}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="submit" disabled={path.trim() === ""} aria-busy={checking || undefined}>
            Choose
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
