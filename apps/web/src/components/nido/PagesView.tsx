import { useEffect, useRef } from "react";
import { DropdownMenuItem } from "@nido/ui";
import { usePages } from "@/api/content-queries";
import { cn } from "@/lib/utils";
import { contentsPlaceholders } from "./contents-placeholders";
import { ContentsTable, useContentsTableRowHeight } from "./ContentsTable";
import { FolderPath } from "./FolderPath";
import { LoadError } from "./LoadError";
import { NewItemRows } from "./new-item/new-item-rows";
import { useNewPage } from "./new-item/use-new-page";
import { rowsThatFit } from "./placeholder-shapes";
import { AddButton } from "./upload/UploadMenus";
import { useShowHidden } from "./use-show-hidden";
import { viewportClass } from "./viewport";
import { FIXED_TAB_KEYS, useWorkspace } from "./workspace-context";
import { WorkspacePage } from "./WorkspacePage";

/**
 * The Pages context's home view: the Nest's Pages by their titles, grouped by the folder they're
 * in. Its + offers New page, which makes an "Untitled" Page at the Nest's top at once and opens it.
 */
export function PagesView() {
  const rowHeight = useContentsTableRowHeight();
  const { nest, showTab, showDetails } = useWorkspace();
  const [showHidden] = useShowHidden();
  const pages = usePages(nest.id, { showHidden });
  const scrollRef = useRef<HTMLDivElement>(null);
  const { newPage } = useNewPage();

  useEffect(() => {
    showTab({ key: FIXED_TAB_KEYS.pages, label: "Pages", kind: "page", path: null });
  }, [showTab]);

  return (
    <WorkspacePage
      crumbs={[{ label: nest.displayName, path: "." }, { label: "Pages" }]}
      scrollRef={scrollRef}
      tabKey={FIXED_TAB_KEYS.pages}
      busy={pages.isPending}
    >
      <div className={cn(viewportClass, "flex min-h-full flex-col")}>
        <h1 className="nido-page-title mb-6">Pages</h1>
        {pages.isPending ? (
          <div role="status" aria-label="Loading Pages" aria-busy="true">
            <ContentsTable
              placeholders={contentsPlaceholders(null, "pages", rowsThatFit(rowHeight))}
              scrollRef={scrollRef}
              onShowDetails={showDetails}
              showType={false}
            />
          </div>
        ) : pages.isError ? (
          <LoadError
            subject="list of Pages"
            error={pages.error}
            onRetry={() => void pages.refetch()}
          />
        ) : pages.data.groups.length === 0 ? (
          <p className="text-ui-base text-muted-foreground py-10">No Pages yet</p>
        ) : (
          pages.data.groups.map((group) => (
            <section key={group.groupPath} aria-label={group.groupName} className="mb-8">
              <h2 className="text-ui-sm text-muted-foreground mb-2 px-3 font-semibold break-words">
                <FolderPath path={group.groupPath} nestName={group.groupName} />
              </h2>
              <ContentsTable
                items={group.pages}
                scrollRef={scrollRef}
                onShowDetails={showDetails}
                showType={false}
                titles
              />
            </section>
          ))
        )}
        <AddButton>
          <NewItemRows Item={DropdownMenuItem} actions={{ "new-page": () => newPage(".") }} />
        </AddButton>
      </div>
    </WorkspacePage>
  );
}
