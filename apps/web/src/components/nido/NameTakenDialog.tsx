import type { ItemKind } from "@nido/core/content-contract";
import { useRef, type ReactNode } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  SheetContent,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "./use-media-query";

/**
 * One answer to a taken name. `safe` is for a choice that loses nothing, such as Keep both: a soft
 * blue tint, with its label in the link color for contrast in dark. `replace`, which sends the
 * item there to trash, is amber. Without a tint the choice is plain.
 */
export type NameTakenChoice<Id extends string> = {
  id: Id;
  label: string;
  tint?: "safe" | "replace";
};

/** The choices of a restore, a move and a copy: Keep both, then Replace. Cancel comes last. */
export const KEEP_BOTH_OR_REPLACE: readonly NameTakenChoice<"keep-both" | "replace">[] = [
  { id: "keep-both", label: "Keep both", tint: "safe" },
  { id: "replace", label: "Replace", tint: "replace" },
];

/** The question's title: a folder's, a Page's (a project's included), or a file's for anything else. */
export function nameTakenTitle(item: { kind: ItemKind }): string {
  switch (item.kind) {
    case "container":
      return "Folder already exists";
    case "page":
      return "Page already exists";
    default:
      return "File already exists";
  }
}

const TINTS = {
  safe: "border-primary/30 bg-primary/10 text-link hover:bg-primary/15 dark:border-primary/40 dark:bg-primary/15 dark:hover:bg-primary/25",
  replace:
    "border-status-warning-foreground/30 bg-status-warning text-status-warning-foreground hover:bg-status-warning/80 dark:border-status-warning-foreground/30 dark:bg-status-warning dark:hover:bg-status-warning/80",
} as const;

/** Phones, below the `sm` breakpoint, get a bottom sheet. */
const PHONE = "(max-width: 639px)";

/**
 * The question asked when a name is taken. Closing it any way other than a choice, Escape included,
 * is Cancel. Its content is a `NameTakenContent`; key it by the question when a new one should
 * start clear.
 */
export function NameTakenDialog({
  open,
  onCancel,
  children,
}: {
  open: boolean;
  onCancel(): void;
  children: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      {children}
    </Dialog>
  );
}

/**
 * A short title, one line naming what's there, then the choices and Cancel, in a small dialog or a
 * bottom sheet on phones. Cancel has first focus, so a stray Enter replaces nothing. `option`, such
 * as a box that makes the choice for the other names too, sits under the line. Once it closes,
 * focus goes to `returnFocus` if it's still on the page.
 */
export function NameTakenContent<Id extends string>({
  title,
  line,
  choices,
  option,
  returnFocus,
  onChoose,
  onCancel,
}: {
  title: string;
  line: ReactNode;
  choices: readonly NameTakenChoice<Id>[];
  option?: ReactNode;
  /** What had focus before the question, such as the item a move started from. */
  returnFocus?: HTMLElement | null;
  onChoose(choice: Id): void;
  onCancel(): void;
}) {
  const phone = useMediaQuery(PHONE);
  const cancel = useRef<HTMLButtonElement>(null);
  const focusCancel = (event: Event) => {
    event.preventDefault();
    cancel.current?.focus();
  };
  const focusBack = (event: Event) => {
    if (!returnFocus?.isConnected) return;
    event.preventDefault();
    // The next question, opened as this one closed, keeps its focus.
    if (document.activeElement?.closest('[role="dialog"]')) return;
    returnFocus.focus();
  };

  const text = (
    <div className="flex flex-col gap-1">
      <DialogTitle className="text-ui-base">{title}</DialogTitle>
      <DialogDescription className="text-ui-sm break-words">{line}</DialogDescription>
    </div>
  );
  const buttons = (
    <>
      {choices.map((choice) => (
        <Button
          key={choice.id}
          size="sm"
          variant="outline"
          className={cn(phone && "h-10", choice.tint && TINTS[choice.tint])}
          onClick={() => onChoose(choice.id)}
        >
          {choice.label}
        </Button>
      ))}
      <Button
        ref={cancel}
        size="sm"
        variant="outline"
        // On phones, Cancel takes the bottom row on its own.
        className={cn(phone && "col-span-2 h-10")}
        onClick={onCancel}
      >
        Cancel
      </Button>
    </>
  );

  if (phone) {
    return (
      <SheetContent
        side="bottom"
        showCloseButton={false}
        onOpenAutoFocus={focusCancel}
        onCloseAutoFocus={focusBack}
        className="rounded-t-sheet gap-4 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div aria-hidden className="bg-muted-foreground/30 mx-auto h-1 w-9 rounded-full" />
        {text}
        {option}
        <div className="grid grid-cols-2 gap-2">{buttons}</div>
      </SheetContent>
    );
  }

  return (
    <DialogContent
      showCloseButton={false}
      onOpenAutoFocus={focusCancel}
      onCloseAutoFocus={focusBack}
      className="gap-4 p-5 sm:max-w-[30rem]"
    >
      {text}
      <div className="flex items-center justify-between gap-3">
        <div>{option}</div>
        <div className="flex gap-2">{buttons}</div>
      </div>
    </DialogContent>
  );
}
