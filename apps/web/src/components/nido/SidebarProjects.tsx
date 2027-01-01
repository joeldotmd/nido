import { useCallback, useEffect, useRef, useState } from "react";
import { useProjects } from "@/api/content-queries";
import { cn } from "@/lib/utils";
import { useListDrags } from "./drag/item-drags";
import { landedClass } from "./drag/landed-class";
import { ItemIcon } from "./ItemIcon";
import { contentKind, hiddenReason, itemTitle } from "./item-labels";
import { rememberedRows, useRememberRows } from "./list-shapes";
import { LoadError } from "./LoadError";
import { ItemSidebarEntry } from "./ItemSidebarEntry";
import { RowButtons, useRowButtonsShown } from "./row-buttons/RowButtons";
import { SidebarItemLabel } from "./SidebarItemLabel";
import { ITEM_ROWS, SidebarRowsSkeleton } from "./SidebarRowsSkeleton";
import {
  ItemSelectionContext,
  selectedRowClass,
  stopTextSelection,
  useItemSelection,
} from "./several/item-selection";
import { SelectionLine } from "./several/SelectionLine";
import { useListUploadDrop } from "./upload/use-upload-drop";
import { useNavRowHeight } from "./use-nav-row-height";
import { useShowHidden } from "./use-show-hidden";
import { useWorkspace } from "./workspace-context";

/**
 * The sidebar shows the same projects as the Projects view. Filter them by title. On desktop, each
 * row has its own buttons (`RowButtons`). Drag a project to move it. Drop an item from the sidebar
 * or a file from the computer on a project to put it inside, or below the last row to put it at the
 * top of the Nest. `useItemSelection` tracks selected projects. The count appears above the list.
 */
export function SidebarProjects({
  activePath,
  filter = "",
  selectedPaths = NO_PATHS,
  tintOpenItem = false,
  onSelectedShown,
}: {
  activePath: string | null;
  /** Shows only the Projects whose titles hold it, ignoring case. */
  filter?: string;
  /** Briefly highlight the projects dropped here and scroll the first one into view. */
  selectedPaths?: ReadonlySet<string>;
  /** Highlight the open project too if it was just dropped here. */
  tintOpenItem?: boolean;
  /** Called after the first project in `selectedPaths` scrolls into view. */
  onSelectedShown?(): void;
}) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const projects = useProjects(nest.id, { showHidden });
  const items = projects.data?.items ?? [];
  const scrollRef = useRef<HTMLElement>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const listRef = useCallback((next: HTMLElement | null) => {
    scrollRef.current = next;
    setElement(next);
  }, []);
  const rowHeight = useNavRowHeight();
  const drop = useListUploadDrop(items, { list: scrollRef, size: rowHeight });
  const drags = useListDrags("projects", element, {
    spotAt: drop.spotAt,
    itemAt: (element) => {
      const row = element.closest<HTMLElement>("[data-drop-path]");
      return items.find((item) => item.path === row?.dataset.dropPath) ?? null;
    },
    rowHeight,
  });
  const dropPath = drop.target?.path ?? drags.target?.path ?? null;
  const rowButtons = useRowButtonsShown();

  const wanted = filter.trim().toLocaleLowerCase();
  const shown = (projects.data?.items ?? []).filter((project) =>
    itemTitle(project).toLocaleLowerCase().includes(wanted),
  );
  const selection = useItemSelection(shown);

  const activeIndex = projects.data?.items.findIndex(({ path }) => path === activePath) ?? -1;
  useRememberRows(
    nest.id,
    "projects",
    projects.data?.items.map((project) => ({
      ...ITEM_ROWS[0]!,
      length: itemTitle(project).length,
    })) ?? null,
    activePath === null || activeIndex < 0 ? null : { key: activePath, index: activeIndex },
  );

  // Wait for the list to include the first dropped project before scrolling to it.
  const scrolledFor = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (selectedPaths.size === 0 || scrolledFor.current === selectedPaths) return;
    const row = [...(element?.querySelectorAll<HTMLElement>("[data-drop-path]") ?? [])].find(
      ({ dataset }) => selectedPaths.has(dataset.dropPath ?? ""),
    );
    if (!row) return;
    scrolledFor.current = selectedPaths;
    row.scrollIntoView({ block: "nearest" });
    onSelectedShown?.();
  }, [element, projects.data, filter, selectedPaths, onSelectedShown]);

  if (projects.isPending) {
    return (
      <SidebarRowsSkeleton
        label="Loading projects"
        rows={ITEM_ROWS}
        {...rememberedRows(nest.id, "projects", activePath)}
        className="px-1.5"
      />
    );
  }
  if (projects.isError) {
    return (
      <LoadError
        subject="Projects"
        error={projects.error}
        onRetry={() => void projects.refetch()}
        className="px-3.5"
      />
    );
  }
  if (projects.data.items.length === 0) {
    return <p className="text-navigation text-muted-foreground px-3.5">No projects yet</p>;
  }
  if (shown.length === 0) {
    return <p className="text-navigation text-muted-foreground px-3.5 py-2">No matches</p>;
  }
  const isSelected = (index: number) => {
    const project = shown[index];
    return project !== undefined && (selection?.has(project.path) ?? false);
  };
  return (
    <ItemSelectionContext value={selection}>
      <SelectionLine selection={selection} />
      <nav
        ref={listRef}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto px-1.5 pb-3",
          dropPath === "." && "nido-drop-target rounded-navigation",
        )}
        aria-label="Projects"
        onMouseDown={stopTextSelection}
        {...drop.handlers}
      >
        {shown.map((project, index) => {
          const active = project.path === activePath;
          return (
            <div
              key={project.path}
              data-hidden={hiddenReason(project) === null ? undefined : ""}
              data-drop-path={project.path}
              className={cn(
                project.path === dropPath && "nido-drop-target rounded-navigation",
                project.path === drags.dragged && "opacity-50",
              )}
            >
              <ItemSidebarEntry
                item={project}
                place="projects"
                titled
                depth={0}
                label={<SidebarItemLabel item={project} title />}
                icon={<ItemIcon kind={contentKind(project)} name={project.name} active={active} />}
                active={active}
                rowClassName={
                  isSelected(index)
                    ? selectedRowClass(isSelected(index - 1), isSelected(index + 1))
                    : selectedPaths.has(project.path)
                      ? landedClass(active, tintOpenItem)
                      : undefined
                }
                aria-current={active ? "page" : undefined}
                action={rowButtons ? <RowButtons item={project} list="projects" /> : undefined}
              />
            </div>
          );
        })}
      </nav>
    </ItemSelectionContext>
  );
}

const NO_PATHS: ReadonlySet<string> = new Set();
