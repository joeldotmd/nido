import type { ItemSummary } from "@nido/core/content-contract";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useProjects } from "@/api/content-queries";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DropdownMenuItem,
  UiIcon,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsTable, useContentsTableRowHeight } from "./ContentsTable";
import { NewItemIcon } from "./new-item/NewItemIcon";
import { LoadError } from "./LoadError";
import { NEW_PROJECT_LABEL, useNewProject } from "./new-item/use-new-project";
import { rowsThatFit } from "./placeholder-shapes";
import { SelectableItems } from "./several/SelectableItems";
import { AddButton } from "./upload/UploadMenus";
import { useShowHidden } from "./use-show-hidden";
import { viewportClass } from "./viewport";
import { FIXED_TAB_KEYS, useWorkspace } from "./workspace-context";
import { WorkspacePage } from "./WorkspacePage";
import { NEST_TOP } from "@/api/readings";

/**
 * The Nest's Project Pages. Projects the hidden-file rules hide wait in a collapsed group at the
 * bottom; with the peek on, they're listed in place instead. Its + offers New project, at the
 * Nest's top.
 */
export function ProjectsView() {
  const rowHeight = useContentsTableRowHeight();
  const { nest, showTab, showDetails } = useWorkspace();
  const [showHidden] = useShowHidden();
  const projects = useProjects(nest.id, { showHidden });
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    showTab({ key: FIXED_TAB_KEYS.projects, label: "Projects", kind: "project", path: null });
  }, [showTab]);

  return (
    <WorkspacePage
      crumbs={[{ label: nest.displayName, path: "." }, { label: "Projects" }]}
      scrollRef={scrollRef}
      tabKey={FIXED_TAB_KEYS.projects}
      busy={projects.isPending}
    >
      <div className={cn(viewportClass, "flex min-h-full flex-col")}>
        <div className="mb-6">
          <h1 className="nido-page-title">Projects</h1>
          <p className="text-ui-base text-muted-foreground mt-2">
            Nido pages with the Project role.
          </p>
        </div>
        {projects.isPending ? (
          <div role="status" aria-label="Loading projects" aria-busy="true">
            <ContentsTable
              placeholders={contentsPlaceholders(null, "projects", rowsThatFit(rowHeight))}
              scrollRef={scrollRef}
              onShowDetails={showDetails}
              showType={false}
            />
          </div>
        ) : projects.isError ? (
          <LoadError
            subject="Projects"
            error={projects.error}
            onRetry={() => void projects.refetch()}
          />
        ) : (
          <>
            {projects.data.items.length === 0 ? (
              <p className="text-ui-base text-muted-foreground py-10">No projects yet</p>
            ) : (
              <SelectableItems items={projects.data.items}>
                <ContentsTable
                  items={projects.data.items}
                  scrollRef={scrollRef}
                  onShowDetails={showDetails}
                  showType={false}
                  titles
                />
              </SelectableItems>
            )}
            {projects.data.hidden.length > 0 ? (
              <HiddenProjects
                items={projects.data.hidden}
                scrollRef={scrollRef}
                onShowDetails={showDetails}
              />
            ) : null}
          </>
        )}
        <ProjectsAddButton />
      </div>
    </WorkspacePage>
  );
}

/** The Projects view's +: New project, which opens its dialog with Location at the Nest's top. */
function ProjectsAddButton() {
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const { start, dialog } = useNewProject(button);
  return (
    <>
      <AddButton buttonRef={setButton}>
        <DropdownMenuItem onSelect={() => start(NEST_TOP)}>
          <NewItemIcon kind="project" />
          {NEW_PROJECT_LABEL}
        </DropdownMenuItem>
      </AddButton>
      {dialog}
    </>
  );
}

function HiddenProjects({
  items,
  scrollRef,
  onShowDetails,
}: {
  items: ItemSummary[];
  scrollRef: RefObject<HTMLDivElement | null>;
  onShowDetails(item: ItemSummary): void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-6">
      <CollapsibleTrigger className="text-ui-base text-muted-foreground hover:text-foreground rounded-navigation flex items-center gap-2 px-3 py-2 font-medium">
        <UiIcon icon={open ? "ui.tree.expanded" : "ui.tree.collapsed"} size={12} />
        Hidden projects ({items.length})
      </CollapsibleTrigger>
      <CollapsibleContent data-hidden="">
        <SelectableItems items={items}>
          <ContentsTable
            items={items}
            scrollRef={scrollRef}
            onShowDetails={onShowDetails}
            showType={false}
            titles
          />
        </SelectableItems>
      </CollapsibleContent>
    </Collapsible>
  );
}
