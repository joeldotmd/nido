import { SidebarSearchResults } from "./SidebarSearchResults";
import { SidebarTree } from "./SidebarTree";

/**
 * The Pages sidebar: the Nest's Nido Pages and the folders with one somewhere below, as a tree. Its
 * open folders are its own, apart from the Explorer's. A filter searches the whole Nest's Pages by
 * name, in place of the tree.
 */
export function SidebarPages({
  openPaths,
  onFolderOpenChange,
  activePath,
  selectedPaths,
  tintOpenItem,
  onSelectedShown,
  filter = "",
}: {
  openPaths: Set<string>;
  onFolderOpenChange(path: string, open: boolean): void;
  activePath: string | null;
  /** Paths to highlight briefly in Pages after a drop. */
  selectedPaths?: ReadonlySet<string>;
  tintOpenItem?: boolean;
  onSelectedShown?(): void;
  /** Shows the Pages, and the folders with one below, whose names match it, from the whole Nest. */
  filter?: string;
}) {
  if (filter.trim() !== "") {
    return <SidebarSearchResults query={filter} pagesOnly onChoose={() => {}} />;
  }
  return (
    <SidebarTree
      pagesOnly
      openPaths={openPaths}
      onFolderOpenChange={onFolderOpenChange}
      activePath={activePath}
      selectedPaths={selectedPaths}
      tintOpenItem={tintOpenItem}
      onSelectedShown={onSelectedShown}
    />
  );
}
