import { ListHeader } from "@nido/ui";
import type { ReactNode } from "react";
import { NewItemButton, NewItemFloat, useNewItemFloats } from "./NewItemButton";
import { useNewPage } from "./use-new-page";
import type { SeenPath } from "@/api/readings";

/**
 * "New page" makes a Page called "Untitled" in `folder` at once, without asking, and opens it. On
 * a phone the button floats over the list instead.
 */
export function PagesListHeader({
  filter,
  onFilterChange,
  folder,
  children,
}: {
  filter: string;
  onFilterChange(filter: string): void;
  /** The Nest path the Page goes in: `newItemFolder`'s answer for the shown item. */
  folder: SeenPath;
  children: ReactNode;
}) {
  const { newPage, busy } = useNewPage();
  const floats = useNewItemFloats();
  const newProps = { label: "New page", onNew: () => newPage(folder), busy };

  return (
    <>
      <ListHeader filterLabel="Search pages" filter={filter} onFilterChange={onFilterChange}>
        {floats ? null : <NewItemButton {...newProps} phone={false} />}
      </ListHeader>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {children}
        {floats ? <NewItemFloat {...newProps} /> : null}
      </div>
    </>
  );
}
