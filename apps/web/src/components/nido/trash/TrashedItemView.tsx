import type { TrashedMark } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ApiError } from "@/api/api-client";
import { contentKeys, useItemByPath, useTrash } from "@/api/content-queries";
import { parentPath } from "@/lib/nest-path";
import { DeletedItemView } from "@/routes/DeletedItemView";
import { itemLink } from "@/routes/item-address";
import { ItemPage } from "../ItemPage";
import type { ItemAddress } from "../known-item";
import { LoadError } from "../LoadError";
import { MessageLines } from "../MessageLines";
import { useWorkspace } from "../workspace-context";
import { PageWithoutRow } from "../panel-maximize";
import { useDeleteActions } from "./DeleteProvider";
import { TrashBar, TrashBarDelete, TrashBarRestore } from "./TrashBar";
import { trashError } from "./trash-sentences";
import { useRestore } from "./use-restore";

/** The bar's words. The time left joins them once the trash has a retention time. */
const IN_TRASH = "This item is in the trash.";

/**
 * A trashed item, read from its trash entry and shown as its page, read-only, under the red bar.
 * `tab` says whether its tab is on the entry or on the item's own address (`address`). `mark` is
 * what the item's 404 said of it, when that led here; else its row in the Trash says where it was.
 *
 * When the entry is gone, restored or deleted for good, a tab on the entry moves to the item by
 * the ID it had, which shows it or the deleted-item page. With no ID, it shows the deleted-item
 * page.
 */
export function TrashedItemView({
  entryId,
  tab,
  mark = null,
  address = {},
}: {
  entryId: string;
  tab: "entry" | "item";
  mark?: TrashedMark | null;
  address?: ItemAddress;
}) {
  const { nest, nestParam } = useWorkspace();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const trash = useTrash(nest.id);
  const row = trash.data?.entries.find((entry) => entry.id === entryId) ?? null;
  // Where it was: as the 404 said, else as its row says; a damaged entry's, its name at the top.
  const place = mark?.path ?? row?.path ?? row?.name ?? null;
  const found = useItemByPath(nest.id, place ?? "", { entry: entryId, enabled: place !== null });
  const damaged = row?.damaged ?? (mark !== null && mark.path === null);
  // A damaged entry has no ID on record, whatever the item says.
  const item = useMemo(
    () => (found.data ? (damaged ? { ...found.data, id: null } : found.data) : null),
    [found.data, damaged],
  );
  // What it was last read as, for after its entry is gone.
  const [last, setLast] = useState(item);
  if (item && item !== last) setLast(item);
  const { restore, pending, dialog } = useRestore(nest.id);
  const deletes = useDeleteActions();

  const gone =
    (found.error instanceof ApiError && found.error.code === "not-in-trash") ||
    (tab === "entry" && trash.isSuccess && row === null && !trash.isFetching);
  useEffect(() => {
    if (!gone) return;
    // On the item's own address, its page reads it again and shows what it is now.
    if (tab === "item") {
      void queryClient.invalidateQueries({ queryKey: ["item"] });
    } else if (last && last.id !== null) {
      void navigate({ ...itemLink(nestParam, last), replace: true });
    }
  }, [gone, tab, last, nestParam, navigate, queryClient]);

  function onDelete(returnFocus: HTMLElement) {
    const name = row?.name ?? item?.name;
    const kind = row?.kind ?? item?.kind;
    if (!deletes || name === undefined || kind === undefined) return;
    deletes.deleteEntry(
      { id: entryId, name, kind, path: row?.path ?? mark?.path ?? null },
      returnFocus,
    );
  }

  async function onRestore() {
    const name = row?.name ?? item?.name;
    const kind = row?.kind ?? item?.kind;
    if (name === undefined || kind === undefined) return;
    const restored = await restore({
      id: entryId,
      name,
      kind,
      path: row?.path ?? mark?.path ?? null,
    });
    if (!restored) return;
    // What was missing is back: its page reads it again, at its own address, in this tab.
    void queryClient.invalidateQueries({ queryKey: ["item"] });
    void queryClient.invalidateQueries({
      queryKey: contentKeys.itemByPath(nest.id, restored.path),
    });
    void navigate({
      to: "/n/$nest/open",
      params: { nest: nestParam },
      search: { path: restored.path },
      replace: true,
    });
  }

  if (gone && tab === "entry" && (last === null || last.id === null)) {
    return place === null ? null : (
      <PageWithoutRow>
        <DeletedItemView
          item={{ nestId: nest.id, nest: nestParam, path: place }}
          nearest={parentPath(place)}
        />
      </PageWithoutRow>
    );
  }
  const failed = found.isError && !gone ? found.error : place === null ? trash.error : null;
  if (failed) {
    return (
      <PageWithoutRow>
        <LoadError
          subject="Item"
          error={failed}
          message={
            failed instanceof ApiError && failed.code === "trash-damaged" ? (
              <MessageLines message={trashError(failed, null, { nestName: nest.displayName })} />
            ) : undefined
          }
          onRetry={() => void (place === null ? trash.refetch() : found.refetch())}
        />
      </PageWithoutRow>
    );
  }

  return (
    <>
      <ItemPage
        item={item ?? last}
        address={place === null ? address : { ...address, path: place }}
        mode={undefined}
        onModeChange={() => undefined}
        trashed={{
          place: { entryId, path: place ?? "" },
          tab,
          bar: (
            <TrashBar line={IN_TRASH}>
              <TrashBarRestore
                disabled={pending.has(entryId) || (row ?? item ?? last) === null}
                onRestore={() => void onRestore()}
              />
              {deletes ? (
                <TrashBarDelete
                  disabled={pending.has(entryId) || (row ?? item ?? last) === null}
                  onDelete={(returnFocus) => onDelete(returnFocus)}
                />
              ) : null}
            </TrashBar>
          ),
        }}
      />
      {dialog}
    </>
  );
}
