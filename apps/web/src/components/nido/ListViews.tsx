import { ActivityBar, type ActivityBarTab } from "@nido/ui";
import { useCallback, useState } from "react";
import { ChatsList } from "@/components/chats/ChatsList";
import { useOpenSettingsWindow } from "@/components/settings/settings-window-context";
import { pathLink } from "@/routes/item-address";
import { ACTIVITY_CONTEXTS } from "./activity-contexts";
import { NestPicker } from "./NestPicker";
import { ExplorerListHeader } from "./new-item/ExplorerListHeader";
import { PagesListHeader } from "./new-item/PagesListHeader";
import { ProjectsListHeader } from "./new-item/ProjectsListHeader";
import { useOpenInWorkspace } from "./open-item";
import { useActivityOrder } from "./use-activity-order";
import { SearchDialog } from "./SearchDialog";
import { SidebarPages } from "./SidebarPages";
import { SidebarProjects } from "./SidebarProjects";
import { SidebarSearchResults } from "./SidebarSearchResults";
import { SidebarTree } from "./SidebarTree";
import { TrashSidebarEntry } from "./trash/TrashSidebarEntry";
import { FIXED_TAB_KEYS, useWorkspace } from "./workspace-context";
import type { ActivityContext } from "./workspace-types";

type ListViewsProps = {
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
  newItemFolder: string;
  /** Items the Explorer tints a moment, just uploaded. */
  selectedPaths: ReadonlySet<string>;
  /** Called once the Explorer has drawn the first of `selectedPaths`. */
  onSelectedShown?(): void;
  /** Each list's filter, from `useListFilters()`. */
  filters: ListFilters;
  onFilterChange(list: keyof ListFilters, filter: string): void;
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

/** The left panel's view, which its activity bar switches: a list, or a tab the panel holds. */
export const LIST_VIEWS_ID = "workspace-sidebar-list";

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
 * The left panel's activity bar: the Explorer, Pages, Projects and Chats views in the user's order
 * (`activityBar.order`), with Settings at its bottom. Moving one on the bar saves the new order.
 * Choosing a view shows its list and opens its home view in the main panel: the Projects view,
 * the Nest's top folder, or the Pages view; Chats has none yet, so the main panel stays as it was.
 * In the overlay, choosing a view keeps the overlay open, so its list shows.
 *
 * The tabs the left panel holds follow the views, after a short line. While one shows
 * (`currentTab`), choosing a view only brings its list back (`onShowList`), and the main panel
 * stays as it is.
 */
export function ListViewsBar({
  context,
  onContextChange,
  tabs,
  currentTab = null,
  onChooseTab,
  onShowList,
}: {
  context: ActivityContext;
  onContextChange(context: ActivityContext): void;
  tabs?: readonly ActivityBarTab[];
  currentTab?: string | null;
  onChooseTab?(id: string): void;
  onShowList?(): void;
}) {
  const { nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const openSettings = useOpenSettingsWindow();
  const [contexts, reorder] = useActivityOrder();

  const choose = (chosen: ActivityContext) => {
    onContextChange(chosen);
    if (currentTab !== null) {
      onShowList?.();
      return;
    }
    const options = { keepOverlay: true };
    // Chats has no view of its own in the main panel yet, so what it shows stays.
    if (chosen === "chats") return;
    if (chosen === "projects") {
      openInWorkspace(
        { id: FIXED_TAB_KEYS.projects },
        { to: "/n/$nest/projects", params: { nest: nestParam } },
        options,
      );
    } else if (chosen === "pages") {
      openInWorkspace(
        { id: FIXED_TAB_KEYS.pages },
        { to: "/n/$nest/pages", params: { nest: nestParam } },
        options,
      );
    } else {
      openInWorkspace({ path: "." }, pathLink(nestParam, "."), options);
    }
  };

  return (
    <ActivityBar
      position="left"
      contexts={contexts}
      current={context}
      onChoose={choose}
      onReorder={reorder}
      controls={LIST_VIEWS_ID}
      actions={[{ id: "settings", label: "Settings", icon: "ui.settings", onClick: openSettings }]}
      tabs={tabs}
      currentTab={currentTab}
      onChooseTab={onChooseTab}
    />
  );
}

/**
 * The left panel's views: the chosen view's list (Projects, the Explorer tree, Pages or Chats),
 * which fills the room beside the activity bar. Every list starts with a search box; the Explorer,
 * Pages and Projects have their "New" button beside it, which floats over the list on a phone. The
 * Explorer's and Pages' searches show matches from the whole Nest in place of their trees. The
 * Explorer, Pages and Projects lists end in the fixed "Trash" row. Browsing a list changes nothing
 * in the main panel until an item opens.
 */
export function ListViews({
  context,
  openPaths,
  onFolderOpenChange,
  pageOpenPaths,
  onPageFolderOpenChange,
  activePath,
  newItemFolder,
  selectedPaths,
  onSelectedShown,
  filters,
  onFilterChange,
}: ListViewsProps) {
  const label = ACTIVITY_CONTEXTS.find((entry) => entry.id === context)?.label;
  const setFilter = (list: keyof ListFilters) => (filter: string) => onFilterChange(list, filter);

  return (
    <div
      id={LIST_VIEWS_ID}
      role="tabpanel"
      aria-label={label}
      className="flex min-h-0 flex-1 flex-col pt-1"
    >
      {context === "chats" ? (
        <ChatsList filter={filters.chats} onFilterChange={setFilter("chats")} />
      ) : context === "projects" ? (
        <>
          <ProjectsListHeader
            filter={filters.projects}
            onFilterChange={setFilter("projects")}
            folder={newItemFolder}
          >
            <SidebarProjects activePath={activePath} filter={filters.projects} />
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
                selectedPaths={selectedPaths}
                onSelectedShown={onSelectedShown}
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
