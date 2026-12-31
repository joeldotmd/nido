import type { ItemRole, ItemSummary } from "@nido/core/content-contract";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ApiError } from "@/api/api-client";
import { trashedIn } from "@/api/api-guards";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { contentKeys, useItemById, useItemByPath } from "@/api/content-queries";
import { UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import { InlineCode } from "./code/InlineCode";
import { ItemIcon } from "./ItemIcon";
import { DETAILS_VIEW } from "./panel-views";
import { DetailsCopyMenu } from "./DetailsCopyMenu";
import { InlineCodeText } from "./InlineCodeText";
import { useWorkspace, type WorkspaceTab } from "./workspace-context";
import { contentKind, formatItemDate, formatItemSize, itemTypeLabel } from "./item-labels";
import { copyAnnouncement, useCopyText } from "./use-copy-text";

const roleLabels: Record<ItemRole, string> = {
  project: "Project",
  area: "Area",
  resource: "Resource",
  "work-item": "Work item",
};

/** A label with its value below it, so a long value gets the panel's full width. */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-(--details-label-gap) py-(--details-row-padding-y)">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * Lets a path wrap after each slash and keeps each folder's name whole where it fits on a line; a
 * hyphen in it would otherwise let the line break there.
 */
function BreakablePath({ path }: { path: string }) {
  const parts = path.split("/");
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? <wbr /> : null}
      <span className="inline-block max-w-full">
        {part}
        {index < parts.length - 1 ? "/" : null}
      </span>
    </Fragment>
  ));
}

/**
 * A value in Details that copies itself when clicked. `what` names it, as in "Copy ID", for the
 * copy's result and for what a screen reader hears.
 */
function CopyValue({
  what,
  text,
  copier,
  children,
}: {
  what: string;
  text: string;
  copier: ReturnType<typeof useCopyText>;
  children: ReactNode;
}) {
  const { result, copy } = copier;
  const shown = result?.text === text ? result : null;
  return (
    <button
      type="button"
      className="group rounded-control hover:bg-accent dark:hover:bg-accent/50 focus-visible:ring-ring -mx-(--details-copy-padding-x) inline-flex max-w-[calc(100%+2*var(--details-copy-padding-x))] min-w-0 items-baseline gap-2 px-(--details-copy-padding-x) text-left outline-none focus-visible:ring-(length:--focus-ring-width)"
      // Named from the value itself, as the path's layout splits its text into blocks.
      aria-label={`Copy ${what} ${text}`}
      onClick={() => copy(what, text)}
    >
      <span className="min-w-0 wrap-anywhere">{children}</span>
      <span
        aria-hidden
        className={cn(
          "text-ui-xs shrink-0",
          shown === null &&
            "text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
          shown?.copied === false && "text-destructive-text",
        )}
      >
        {shown === null ? "Copy" : shown.copied ? "Copied" : "Copy failed"}
      </span>
    </button>
  );
}

/**
 * `item` as Nido has it now, looked up by its ID, else its path, so it follows renames and moves.
 * It's `item` itself until the answer comes. `gone` is true once nothing has it.
 */
function useCurrentItem(item: ItemSummary) {
  const { nest } = useWorkspace();
  const byId = useItemById(item.id ?? "", { enabled: item.id !== null });
  const byPath = useItemByPath(nest.id, item.path, { enabled: item.id === null });
  const error = item.id === null ? byPath.error : byId.error;
  return {
    current: (item.id === null ? byPath.data : byId.data?.summary) ?? item,
    // A trashed item isn't gone: its details stay open on it.
    gone:
      error instanceof ApiError && error.kind === "not-found" && trashedIn(error.details) === null,
  };
}

/**
 * The item `tab` shows, for Details. It's null with no tab (`null`), for a tab that shows no item,
 * such as Projects, the Trash or a chat, and for one Nido can't find. While Nido looks the item up,
 * or while no tab matches the address yet (`undefined`), as a link opens, it stays the item before.
 */
export function useTabItem(
  nestId: string,
  tab: WorkspaceTab | null | undefined,
): ItemSummary | null {
  const path = tab && !tab.key.startsWith("/") ? tab.path : null;
  // A tab's key is its item's ID, or its path while it has none.
  const id = path !== null && tab?.key !== path ? (tab?.key ?? null) : null;
  // Let the tab decide when to retry failed reads, including after a restore.
  const queryClient = useQueryClient();
  const failed = (key: QueryKey) => queryClient.getQueryState(key)?.status === "error";
  const byId = useItemById(id ?? "", {
    enabled: id !== null && !failed(contentKeys.itemById(id ?? "")),
  });
  const byPath = useItemByPath(nestId, path ?? "", {
    enabled: path !== null && id === null && !failed(contentKeys.itemByPath(nestId, path ?? "")),
  });
  const lookup = id === null ? byPath : byId;
  const found = id === null ? byPath.data : byId.data?.summary;
  // While another tab's item loads, the one shown before stays, so Details doesn't close and open.
  const [shown, setShown] = useState<ItemSummary | null>(null);
  const next =
    tab === undefined ? shown : path === null || lookup.isError ? null : (found ?? shown);
  if (next !== shown) setShown(next);
  return next;
}

/** The Details header falls back to the view name and icon when no item is selected. */
export function DetailsViewHeader({
  item,
  nestName,
}: {
  item: ItemSummary | null;
  nestName: string;
}) {
  return (
    <h2 className="text-ui-base flex min-w-0 flex-1 items-center gap-(--panel-header-gap) pl-(--details-header-padding-start) font-semibold">
      {item ? (
        <DetailsItemName item={item} nestName={nestName} />
      ) : (
        <>
          <UiIcon icon={DETAILS_VIEW.icon} />
          <span className="truncate">{DETAILS_VIEW.label}</span>
        </>
      )}
    </h2>
  );
}

function DetailsItemName({ item: opened, nestName }: { item: ItemSummary; nestName: string }) {
  const { nest } = useWorkspace();
  const { current: item } = useCurrentItem(opened);
  return (
    <>
      <ItemIcon
        kind={contentKind(item)}
        name={item.name}
        layout={item.collectionLayout}
        path={item.path}
        ownIcon={item.path === "." ? nest.icon : null}
      />
      <span className="truncate">{item.path === "." ? nestName : item.name}</span>
    </>
  );
}

/** Shown when the current tab has no details and the panel has other views. */
export function NoDetails() {
  return (
    <p className="text-muted-foreground text-ui-sm px-(--panel-padding-x) pt-(--panel-section-gap)">
      Nothing to show for this tab.
    </p>
  );
}

/** The Details view. It follows the item as it changes, and `onGone` runs once nothing has it. */
export function DetailsView({
  item: opened,
  nestName,
  onGone,
}: {
  item: ItemSummary;
  /** Names the Nest top. */
  nestName: string;
  onGone(): void;
}) {
  const copier = useCopyText();
  const { current: item, gone } = useCurrentItem(opened);
  useEffect(() => {
    if (gone) onGone();
  }, [gone, onGone]);
  const name = item.path === "." ? nestName : item.name;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <p className="text-muted-foreground text-ui-sm px-(--panel-padding-x) pt-(--panel-section-gap) pb-(--details-type-gap)">
        {itemTypeLabel(item)}
      </p>
      <DetailsCopyMenu item={item} name={name} copy={copier.copy}>
        <dl className="text-ui-sm px-(--panel-padding-x)">
          <Detail label="Path">
            {item.path === "." ? (
              "—"
            ) : (
              <CopyValue what="path" text={item.path} copier={copier}>
                <InlineCode>
                  <BreakablePath path={item.path} />
                </InlineCode>
              </CopyValue>
            )}
          </Detail>
          <Detail label="Size">{formatItemSize(item.size)}</Detail>
          <Detail label="Modified">{formatItemDate(item.modifiedAt)}</Detail>
          <Detail label="Created">
            {item.createdAt === null ? "—" : formatItemDate(item.createdAt)}
          </Detail>
          <Detail label="ID">
            {item.id === null ? (
              "None yet"
            ) : (
              <CopyValue what="ID" text={item.id} copier={copier}>
                <InlineCode>{item.id}</InlineCode>
              </CopyValue>
            )}
          </Detail>
          {item.kind === "page" ? (
            <Detail label="Page role">{item.role ? roleLabels[item.role] : "None"}</Detail>
          ) : null}
        </dl>
      </DetailsCopyMenu>
      {item.issues.length > 0 ? (
        <ul
          className="text-ui-sm text-destructive-text space-y-(--details-problem-gap) px-(--panel-padding-x) pt-(--panel-section-gap)"
          aria-label="Problems"
        >
          {item.issues.map((issue) => (
            <li key={issue.code}>
              <InlineCodeText message={issue.message} />
            </li>
          ))}
        </ul>
      ) : null}
      <p role="status" className="sr-only">
        {copyAnnouncement(copier.result)}
      </p>
    </div>
  );
}
