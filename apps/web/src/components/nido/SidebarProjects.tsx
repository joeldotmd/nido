import { useProjects } from "@/api/content-queries";
import { cn } from "@/lib/utils";
import { ItemIcon } from "./ItemIcon";
import { contentKind, hiddenReason, itemTitle } from "./item-labels";
import { rememberedRows, useRememberRows } from "./list-shapes";
import { LoadError } from "./LoadError";
import { ItemSidebarEntry } from "./ItemSidebarEntry";
import { RowButtons, useRowButtonsShown } from "./row-buttons/RowButtons";
import { SidebarItemLabel } from "./SidebarItemLabel";
import { ITEM_ROWS, SidebarRowsSkeleton } from "./SidebarRowsSkeleton";
import { useListUploadDrop } from "./upload/use-upload-drop";
import { useShowHidden } from "./use-show-hidden";
import { useWorkspace } from "./workspace-context";

/**
 * The Projects list: the Nest's Project Pages, the same ones the Projects view shows. Files dragged
 * in from the system upload into the Project under the pointer, or below the rows, the Nest's top.
 * Each Project shows its title. A filter narrows the list by that title. On a computer each row
 * has its buttons (`RowButtons`).
 */
export function SidebarProjects({
  activePath,
  filter = "",
}: {
  activePath: string | null;
  /** Shows only the Projects whose titles hold it, ignoring case. */
  filter?: string;
}) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const projects = useProjects(nest.id, { showHidden });
  const drop = useListUploadDrop(projects.data?.items ?? []);
  const dropPath = drop.target?.path ?? null;
  const rowButtons = useRowButtonsShown();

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
  const wanted = filter.trim().toLocaleLowerCase();
  const shown = projects.data.items.filter((project) =>
    itemTitle(project).toLocaleLowerCase().includes(wanted),
  );
  if (shown.length === 0) {
    return <p className="text-navigation text-muted-foreground px-3.5 py-2">No matches</p>;
  }
  return (
    <nav
      className={cn(
        "min-h-0 flex-1 overflow-y-auto px-1.5 pb-3",
        dropPath === "." && "nido-drop-target rounded-navigation",
      )}
      aria-label="Projects"
      {...drop.handlers}
    >
      {shown.map((project) => {
        const active = project.path === activePath;
        return (
          <div
            key={project.path}
            data-hidden={hiddenReason(project) === null ? undefined : ""}
            data-drop-path={project.path}
            className={cn(project.path === dropPath && "nido-drop-target rounded-navigation")}
          >
            <ItemSidebarEntry
              item={project}
              place="projects"
              titled
              depth={0}
              label={<SidebarItemLabel item={project} title />}
              icon={<ItemIcon kind={contentKind(project)} name={project.name} active={active} />}
              active={active}
              aria-current={active ? "page" : undefined}
              action={rowButtons ? <RowButtons item={project} list="projects" /> : undefined}
            />
          </div>
        );
      })}
    </nav>
  );
}
