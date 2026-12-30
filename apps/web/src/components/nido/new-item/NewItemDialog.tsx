import { useId, useState, type FormEvent } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  cn,
} from "@nido/ui";
import { useCreateItem } from "@/api/create-queries";
import { readingOf } from "@/api/readings";
import { pathLink } from "@/routes/item-address";
import { InlineCodeText } from "../InlineCodeText";
import { useOpenInWorkspace } from "../open-item";
import { useWorkspace } from "../workspace-context";
import { createError, NEW_NAME_HAS_SLASH } from "./new-item-sentences";
import type { SeenPath } from "@/api/readings";

/** The kind of item to create and its destination folder with the folder's reading. */
export type NewItemNaming = { kind: "folder" | "file"; folder: SeenPath };

const TITLES = { folder: "New folder", file: "New file" } as const;

/**
 * Asks for a new item's name, then makes it and opens it. The dialog stays open while Create is at
 * work, so the item opens or a refusal shows under the field. Focus goes back to `returnFocus`
 * once it has closed.
 */
export function NewItemDialog({
  naming,
  open,
  onOpenChange,
  returnFocus,
  onOpened,
  onClosed,
}: {
  naming: NewItemNaming;
  open: boolean;
  onOpenChange(open: boolean): void;
  returnFocus: HTMLElement | null;
  /** Called once the item made has opened. */
  onOpened?(): void;
  /** Called once the dialog has finished closing. */
  onClosed?(): void;
}) {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);
  const [name, setName] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const formId = useId();
  const fieldId = useId();
  const errorId = useId();
  const busy = create.isPending;

  // The item goes in the folder: a `/` would put it in another one.
  const fieldError = name.includes("/") ? NEW_NAME_HAS_SLASH : refusal;
  const canCreate = open && name.trim() !== "" && !name.includes("/") && !busy;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canCreate) return;
    const asked = { kind: naming.kind, folder: naming.folder.path, name };
    create.mutate(
      { ...asked, folder: naming.folder },
      {
        onSuccess: (created) => {
          const { path } = created;
          onOpenChange(false);
          openInWorkspace({ path }, pathLink(nestParam, path, readingOf(created)));
          onOpened?.();
        },
        onError: (failure) =>
          setRefusal(createError(failure, { ...asked, nestName: nest.displayName })),
      },
    );
  };

  return (
    // Escape, Cancel, Close and a click outside wait for the create: it opens the item or says why not.
    <Dialog open={open} onOpenChange={(next) => (next || !busy) && onOpenChange(next)}>
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          onClosed?.();
          // The item opened takes focus where it goes; else what opened the dialog gets it back.
          if (!returnFocus?.isConnected) return;
          event.preventDefault();
          returnFocus.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{TITLES[naming.kind]}</DialogTitle>
        </DialogHeader>
        <form id={formId} onSubmit={submit} className="flex flex-col gap-2">
          <Label htmlFor={fieldId}>Name</Label>
          <Input
            id={fieldId}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setRefusal(null);
            }}
            readOnly={busy}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={fieldError !== null}
            aria-describedby={fieldError === null ? undefined : errorId}
          />
          {fieldError === null ? null : (
            <p id={errorId} role="alert" className="text-destructive-text text-dialog">
              <InlineCodeText message={fieldError} />
            </p>
          )}
        </form>
        <DialogFooter>
          <Button
            type="submit"
            form={formId}
            disabled={!canCreate && !busy}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
            className={cn(busy && "opacity-60")}
          >
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
