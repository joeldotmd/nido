import { useNameSearch } from "@/api/content-queries";
import { parentPath } from "@/lib/nest-path";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { ItemIcon } from "./ItemIcon";
import { contentKind, hiddenReason, itemTitle } from "./item-labels";
import { FolderPath } from "./FolderPath";
import { LoadError } from "./LoadError";
import { ItemSidebarEntry } from "./ItemSidebarEntry";
import { ITEM_ROWS, SidebarRowsSkeleton } from "./SidebarRowsSkeleton";
import { useShowHidden } from "./use-show-hidden";
import { useWorkspace } from "./workspace-context";

/** How long typing pauses before the Nest is searched, in milliseconds. */
const SEARCH_DELAY = 200;

/**
 * Items in the whole Nest whose names match `query`, each with the folder it's in. With
 * `pagesOnly`, only Nido Pages and the folders with one somewhere below, each Page showing its
 * title.
 */
export function SidebarSearchResults({
  query,
  onChoose,
  pagesOnly = false,
}: {
  query: string;
  /** Runs as a result opens, before it shows. */
  onChoose(): void;
  /** Finds only Nido Pages and the folders with one below, as the Pages sidebar lists them. */
  pagesOnly?: boolean;
}) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const name = useDebouncedValue(query, SEARCH_DELAY);
  const results = useNameSearch(nest.id, name, { showHidden, pagesOnly });

  if (results.isPending) {
    return <SidebarRowsSkeleton label="Searching" rows={ITEM_ROWS} second className="px-1.5" />;
  }
  if (results.isError) {
    return (
      <LoadError
        subject="Search results"
        error={results.error}
        onRetry={() => void results.refetch()}
        className="px-3.5"
      />
    );
  }
  const { items, truncated } = results.data;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
      {items.length === 0 ? (
        <p className="text-navigation text-muted-foreground px-2 py-2">No matches</p>
      ) : (
        <ul aria-label="Search results">
          {items.map((item) => (
            <li key={item.path} data-hidden={hiddenReason(item) === null ? undefined : ""}>
              <ItemSidebarEntry
                item={item}
                place="search"
                titled={pagesOnly}
                onOpen={onChoose}
                depth={0}
                label={
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{pagesOnly ? itemTitle(item) : item.name}</span>
                    <span className="text-sub text-muted-foreground truncate">
                      <FolderPath path={parentPath(item.path)} nestName={nest.displayName} />
                    </span>
                  </span>
                }
                icon={
                  <ItemIcon
                    kind={contentKind(item)}
                    name={item.name}
                    layout={item.collectionLayout}
                  />
                }
              />
            </li>
          ))}
        </ul>
      )}
      {truncated ? (
        <p className="text-sub text-muted-foreground px-2 py-2">Showing the first 200 matches</p>
      ) : null}
    </div>
  );
}
