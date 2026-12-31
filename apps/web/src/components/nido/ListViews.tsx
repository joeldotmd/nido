import { useCallback, useState } from "react";
import { ChatsList } from "@/components/chats/ChatsList";
import { ACTIVITY_CONTEXTS } from "./activity-contexts";
import { NestPicker } from "./NestPicker";
import { ExplorerListHeader } from "./new-item/ExplorerListHeader";
import { PagesListHeader } from "./new-item/PagesListHeader";
import { ProjectsListHeader } from "./new-item/ProjectsListHeader";
import { SearchDialog } from "./SearchDialog";
import { SidebarPages } from "./SidebarPages";
import { SidebarProjects } from "./SidebarProjects";
import { SidebarSearchResults } from "./SidebarSearchResults";
import { SidebarTree } from "./SidebarTree";
import { TrashSidebarEntry } from "./trash/TrashSidebarEntry";
import type { SidebarList } from "./drag/item-drags";
import type { ActivityContext } from "./workspace-types";
import type { SeenPath } from "@/api/readings";

type ListViewsProps = {
  /** ID of the tab panel controlled by the activity bar. */
  id: string;
  /** The view on the activity bar whose list shows. */
  context: ActivityContext;
  openPaths: Set<string>;
  onFolderOpenChange(path: string, open: boolean): void;
  /** The Pages sidebar's open folders, apart from the Explorer's. */
  pageOpenPaths: Set<string>;
  onPageFolderOpenChange(path: string, open: boolean): void;
  /** The shown item's path, marked in the lists. */
  activePath: string | null;
  /**
   * Where a list's "New" action puts its item, by `newItemFolder`: inside the shown item when it
   * can hold others, else in its folder.
   */
  newItemFolder: SeenPath;
  /** Items to highlight briefly after an upload or drop. */
  selected: SelectedItems;
  /** Called when the list displays the first selected item. */
  onSelectedShown?(): void;
  /** Each list's filter, from `useListFilters()`. */
  filters: ListFilters;
  onFilterChange(list: keyof ListFilters, filter: string): void;
};

/**
 * Only the destination list highlights these paths. Set `tintOpenItem` to include the open item.
 */
export type SelectedItems = {
  list: SidebarList;
  paths: ReadonlySet<string>;
  tintOpenItem: boolean;
};

/** What each list's search box holds. */
export type ListFilters = Record<"explorer" | "pages" | "projects" | "chats", string>;

/**
 * Each list's filter, kept by the panel around `ListViews` so it outlives the lists: while another
 * view shows, or a tab the panel holds shows in their place.
 */
export function useListFilters() {
  const [filters, setFilters] = useState<ListFilters>({
    explorer: "",
    pages: "",
    projects: "",
    chats: "",
  });
  const setFilter = useCallback(
    (list: keyof ListFilters, filter: string) =>
      setFilters((current) => ({ ...current, [list]: filter })),
    [],
  );
  return [filters, setFilter] as const;
}

/**
 * The header of the Explorer, Pages, Projects and Chats views, in their panel's top row: the Nest
 * picker and Search. In a maximized panel, the picker keeps its own width.
 */
export function ListViewsHeader({ maximized = false }: { maximized?: boolean }) {
  return (
    <>
      <NestPicker fill={!maximized} />
      <SearchDialog />
    </>
  );
}

/**
 * The selected list (Explorer, Pages, Projects, or Chats),
 * which fills the room beside the activity bar. Every list starts with a search box; the Explorer,
 * Pages and Projects have their "New" button beside it, which floats over the list on a phone. The
 * Explorer's and Pages' searches show matches from the whole Nest in place of their trees. The
 * Explorer, Pages and Projects lists end in the fixed "Trash" row. Browsing a list changes nothing
 * in the main panel until an item opens.
 */
export function ListViews({
  id,
  context,
  openPaths,
  onFolderOpenChange,
  pageOpenPaths,
  onPageFolderOpenChange,
  activePath,
  newItemFolder,
  selected,
  onSelectedShown,
  filters,
  onFilterChange,
}: ListViewsProps) {
  const label = ACTIVITY_CONTEXTS.find((entry) => entry.id === context)?.label;
  const setFilter = (list: keyof ListFilters) => (filter: string) => onFilterChange(list, filter);
  const selectedIn = (list: SidebarList) =>
    selected.list === list
      ? { selectedPaths: selected.paths, tintOpenItem: selected.tintOpenItem, onSelectedShown }
      : {};

  return (
    <div id={id} role="tabpanel" aria-label={label} className="flex min-h-0 flex-1 flex-col pt-1">
      {context === "chats" ? (
        <ChatsList filter={filters.chats} onFilterChange={setFilter("chats")} />
      ) : context === "projects" ? (
        <>
          <ProjectsListHeader
            filter={filters.projects}
            onFilterChange={setFilter("projects")}
            folder={newItemFolder}
          >
            <SidebarProjects
              activePath={activePath}
              filter={filters.projects}
              {...selectedIn("projects")}
            />
          </ProjectsListHeader>
          <TrashSidebarEntry show="projects" />
        </>
      ) : context === "pages" ? (
        <>
          <PagesListHeader
            filter={filters.pages}
            onFilterChange={setFilter("pages")}
            folder={newItemFolder}
          >
            <SidebarPages
              openPaths={pageOpenPaths}
              onFolderOpenChange={onPageFolderOpenChange}
              activePath={activePath}
              filter={filters.pages}
              {...selectedIn("pages")}
            />
          </PagesListHeader>
          <TrashSidebarEntry show="pages" />
        </>
      ) : (
        <>
          <ExplorerListHeader
            filter={filters.explorer}
            onFilterChange={setFilter("explorer")}
            folder={newItemFolder}
          >
            {filters.explorer.trim() === "" ? (
              <SidebarTree
                openPaths={openPaths}
                onFolderOpenChange={onFolderOpenChange}
                activePath={activePath}
                {...selectedIn("explorer")}
              />
            ) : (
              // The search looks through the whole Nest by name, not only the open folders.
              <SidebarSearchResults query={filters.explorer} onChoose={() => {}} />
            )}
          </ExplorerListHeader>
          <TrashSidebarEntry show="all" />
        </>
      )}
    </div>
  );
}
