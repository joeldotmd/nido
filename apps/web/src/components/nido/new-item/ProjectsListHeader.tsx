import { ListHeader } from "@nido/ui";
import { useState, type ReactNode } from "react";
import { NewItemButton, NewItemFloat, useNewItemFloats } from "./NewItemButton";
import { NEW_PROJECT_LABEL, useNewProject } from "./use-new-project";
import type { SeenPath } from "@/api/readings";

/**
 * "New project" opens the New project dialog with Location at `folder`. On a phone the button
 * floats over the list instead.
 */
export function ProjectsListHeader({
  filter,
  onFilterChange,
  folder,
  children,
}: {
  filter: string;
  onFilterChange(filter: string): void;
  /** Where the Project goes unless Location is changed: `newItemFolder`'s answer for the shown item. */
  folder: SeenPath;
  children: ReactNode;
}) {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const { start, dialog } = useNewProject(button);
  const floats = useNewItemFloats();
  const newProps = { label: NEW_PROJECT_LABEL, onNew: () => start(folder), buttonRef: setButton };

  return (
    <>
      <ListHeader filterLabel="Search projects" filter={filter} onFilterChange={onFilterChange}>
        {floats ? null : <NewItemButton {...newProps} phone={false} />}
      </ListHeader>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {children}
        {floats ? <NewItemFloat {...newProps} /> : null}
      </div>
      {dialog}
    </>
  );
}
