import type { NewProjectTemplate } from "@nido/core/content-contract";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from "@nido/ui";
import { useCreateItem } from "@/api/create-queries";
import { readingOf } from "@/api/readings";
import { pathLink } from "@/routes/item-address";
import { FolderPath } from "../FolderPath";
import { InlineCodeText } from "../InlineCodeText";
import { FolderPicker } from "../move/FolderPicker";
import { useOpenInWorkspace } from "../open-item";
import { useWorkspace } from "../workspace-context";
import { createError, NEW_NAME_HAS_SLASH } from "./new-item-sentences";
import type { SeenPath } from "@/api/readings";

/** The templates a new Project starts from, in the order they're offered, General first. */
export const PROJECT_TEMPLATES = {
  general: "General",
  software: "Software",
  research: "Research",
  lightweight: "Lightweight",
} as const satisfies Record<NewProjectTemplate, string>;

function isTemplate(value: string): value is NewProjectTemplate {
  return Object.hasOwn(PROJECT_TEMPLATES, value);
}

/**
 * Asks for a new Project's name, template and place, then makes it and opens it. The dialog stays
 * open while Create is at work, so the Project opens or a refusal shows under the field. Focus
 * goes back to `returnFocus` once it has closed.
 */
export function NewProjectDialog({
  folder,
  open,
  onOpenChange,
  returnFocus,
  onOpened,
  onClosed,
}: {
  /** The initial folder and reading for Location. Use `.` for the Nest root. */
  folder: SeenPath;
  open: boolean;
  onOpenChange(open: boolean): void;
  returnFocus: HTMLElement | null;
  /** Called once the Project made has opened. */
  onOpened?(): void;
  /** Called once the dialog has finished closing. */
  onClosed?(): void;
}) {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<NewProjectTemplate>("general");
  const [location, setLocation] = useState(folder);
  const [picking, setPicking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const formId = useId();
  const nameId = useId();
  const errorId = useId();
  const templateId = useId();
  const locationId = useId();
  const locationValueId = useId();
  const pickerId = useId();
  const busy = create.isPending;

  // The Project goes in Location: a `/` would put it in another folder.
  const fieldError = name.includes("/") ? NEW_NAME_HAS_SLASH : refusal;
  const canCreate = open && name.trim() !== "" && !name.includes("/") && !busy;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canCreate) return;
    const asked = { kind: "project", folder: location.path, name, template } as const;
    // Keep the reading from the list where the user chose the folder.
    create.mutate(
      { ...asked, folder: location },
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
    // Escape, Cancel, Close and a click outside wait for the create: it opens the Project or says why not.
    <Dialog open={open} onOpenChange={(next) => (next || !busy) && onOpenChange(next)}>
      <DialogContent
        aria-describedby={undefined}
        className="grid max-h-[calc(100%-2rem)] grid-rows-[auto_minmax(0,1fr)_auto]"
        onCloseAutoFocus={(event) => {
          onClosed?.();
          // The Project opened takes focus where it goes; else what opened the dialog gets it back.
          if (!returnFocus?.isConnected) return;
          event.preventDefault();
          returnFocus.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
        </DialogHeader>
        <div className="-mx-6 flex min-h-0 flex-col gap-4 overflow-y-auto px-6 py-1">
          {/* Only Name is in the form: Enter there creates. */}
          <form id={formId} onSubmit={submit} className="flex flex-col gap-2">
            <Label htmlFor={nameId}>Name</Label>
            <Input
              id={nameId}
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
          <div className="flex flex-col gap-2">
            <Label id={templateId}>Template</Label>
            <Select
              value={template}
              disabled={busy}
              onValueChange={(next) => {
                if (isTemplate(next)) setTemplate(next);
              }}
            >
              <SelectTrigger className="w-full" aria-labelledby={templateId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(PROJECT_TEMPLATES)
                  .filter(isTemplate)
                  .map((value) => (
                    <SelectItem key={value} value={value}>
                      {PROJECT_TEMPLATES[value]}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label id={locationId}>Location</Label>
            <div className="flex min-w-0 items-center justify-between gap-3">
              <span id={locationValueId} className="text-dialog min-w-0 truncate">
                <FolderPath path={location.path} nestName={nest.displayName} />
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                aria-expanded={picking}
                aria-controls={picking ? pickerId : undefined}
                aria-describedby={`${locationId} ${locationValueId}`}
                onClick={() => setPicking((shown) => !shown)}
              >
                Choose folder
              </Button>
            </div>
            {picking ? (
              <div id={pickerId}>
                <FolderPicker
                  selected={location.path}
                  onSelect={(path) => {
                    setLocation(path);
                    setRefusal(null);
                  }}
                  labelledBy={locationId}
                />
              </div>
            ) : null}
          </div>
        </div>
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
