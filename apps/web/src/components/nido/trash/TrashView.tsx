import { isShownInTrash, isTrashShow, type TrashShow } from "@nido/core/trash-shows";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { ApiError } from "@/api/api-client";
import { useTrash } from "@/api/content-queries";
import { Button } from "@nido/ui";
import { contentsPlaceholders } from "../contents-placeholders";
import { useContentsTableRowHeight } from "../ContentsTable";
import { MessageLines } from "../MessageLines";
import { LoadError } from "../LoadError";
import { rowsThatFit } from "../placeholder-shapes";
import { viewportClass } from "../viewport";
import { FIXED_TAB_KEYS, useWorkspace } from "../workspace-context";
import { WorkspacePage } from "../WorkspacePage";
import { useDeleteActions } from "./DeleteProvider";
import { trashError } from "./trash-sentences";
import { trashEmptyText, trashRetentionLine } from "./trash-view-text";
import { TrashSwitch } from "./TrashSwitch";
import { TrashTable } from "./TrashTable";
import { useRestore } from "./use-restore";

/**
 * The Nest's trash, in its one "Trash" tab. The switch stays when the list it shows has nothing in
 * the trash. "Empty trash" deletes only what that list shows. Where items can't be deleted, as in
 * the demo, Delete and "Empty trash" are left out. The list is read again whenever the trash or
 * the time in trash changes, in this window or elsewhere.
 */
export function TrashView() {
  const rowHeight = useContentsTableRowHeight();
  const { nest, showTab } = useWorkspace();
  // Not tied to the route, so the view also shows where stories put it.
  const search = useSearch({ strict: false });
  const show: TrashShow = isTrashShow(search.show) ? search.show : "all";
  const navigate = useNavigate();
  const trash = useTrash(nest.id);
  const { restore, pending, dialog } = useRestore(nest.id);
  const deletes = useDeleteActions();
  const scrollRef = useRef<HTMLDivElement>(null);

  // Again when the switch changes, so the tab goes back to the list it was left on.
  useEffect(() => {
    showTab({
      key: FIXED_TAB_KEYS.trash,
      label: "Trash",
      kind: "container",
      path: null,
      icon: "ui.navigation.trash",
    });
  }, [showTab, show]);

  const choose = (next: TrashShow) =>
    void navigate({ to: ".", search: next === "all" ? {} : { show: next }, replace: true });
  const entries = trash.isSuccess
    ? trash.data.entries.filter((entry) => isShownInTrash(entry, show))
    : [];
  const empty = trash.isSuccess && entries.length === 0;
  const emptyText = trashEmptyText(show);
  // Show repair instructions when the trash folder is damaged.
  const damaged =
    trash.error instanceof ApiError && trash.error.code === "trash-damaged" ? trash.error : null;
  const trashSwitch = <TrashSwitch value={show} onChange={choose} />;

  return (
    <WorkspacePage
      crumbs={[{ label: nest.displayName, path: "." }, { label: "Trash" }]}
      scrollRef={scrollRef}
      tabKey={FIXED_TAB_KEYS.trash}
      busy={trash.isPending}
    >
      <div className={viewportClass}>
        {empty ? (
          <>
            {trashSwitch}
            <div className="flex min-h-[60vh] items-center justify-center text-center">
              <div className="max-w-md">
                <h1 className="nido-page-title">{emptyText.title}</h1>
                <p className="text-ui-base text-muted-foreground mt-3">{emptyText.body}</p>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h1 className="nido-page-title">Trash</h1>
                {trash.isSuccess && (
                  <p className="text-ui-base text-muted-foreground mt-2">
                    {trashRetentionLine(trash.data.retention)}
                  </p>
                )}
              </div>
              {deletes && trash.isSuccess ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2 shrink-0"
                  onClick={(event) => deletes.emptyTrash(entries, show, event.currentTarget)}
                >
                  Empty trash
                </Button>
              ) : null}
            </div>
            <div className="mb-4">{trashSwitch}</div>
            {trash.isPending ? (
              <div role="status" aria-label="Loading trash" aria-busy="true">
                <TrashTable
                  nestName={nest.displayName}
                  placeholders={contentsPlaceholders(null, "trash", rowsThatFit(rowHeight))}
                />
              </div>
            ) : trash.isError ? (
              <LoadError
                subject="Trash"
                error={trash.error}
                message={
                  damaged ? (
                    <MessageLines
                      message={trashError(damaged, null, { nestName: nest.displayName })}
                    />
                  ) : undefined
                }
                onRetry={() => void trash.refetch()}
              />
            ) : (
              <TrashTable
                entries={entries}
                timeLeft={trash.data.retention !== "never"}
                nestName={nest.displayName}
                restoring={pending}
                onRestore={(entry) => void restore(entry)}
                onDelete={
                  deletes
                    ? (entry, returnFocus) => deletes.deleteEntry(entry, returnFocus)
                    : undefined
                }
              />
            )}
          </>
        )}
      </div>
      {dialog}
    </WorkspacePage>
  );
}
