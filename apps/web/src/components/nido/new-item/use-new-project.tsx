import { useState, type ReactNode } from "react";
import { NewProjectDialog } from "./NewProjectDialog";
import type { SeenPath } from "@/api/readings";

/** The New project row's label, wherever it shows: a list's button, a "+" or a menu. */
export const NEW_PROJECT_LABEL = "New project";

/**
 * `dialog` is the New project dialog, to render beside what calls `start(folder)`. When it closes,
 * focus goes back to the `returnFocus` given to `start`, else to this one. `onOpened` runs once
 * the Project made has opened.
 */
export function useNewProject(returnFocus: HTMLElement | null): {
  start(folder: SeenPath, options?: { returnFocus?: HTMLElement | null; onOpened?(): void }): void;
  dialog: ReactNode;
} {
  const [asked, setAsked] = useState<{
    folder: SeenPath;
    returnFocus: HTMLElement | null;
    onOpened?(): void;
  } | null>(null);
  const [open, setOpen] = useState(false);
  const start = (
    folder: SeenPath,
    options: { returnFocus?: HTMLElement | null; onOpened?(): void } = {},
  ) => {
    setAsked({
      folder,
      returnFocus: options.returnFocus ?? returnFocus,
      onOpened: options.onOpened,
    });
    setOpen(true);
  };
  const dialog =
    asked === null ? null : (
      <NewProjectDialog
        // Each opening starts empty, at its own Location.
        key={asked.folder.path}
        folder={asked.folder}
        open={open}
        onOpenChange={setOpen}
        returnFocus={asked.returnFocus}
        onOpened={asked.onOpened}
        onClosed={() => setAsked(null)}
      />
    );
  return { start, dialog };
}
