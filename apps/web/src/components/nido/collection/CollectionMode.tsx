import type { ItemMode, ItemSummary } from "@nido/core/content-contract";
import { Table, TableBody } from "@nido/ui";
import { useEffect, useId, type RefObject } from "react";
import { ApiError } from "@/api/api-client";
import { localDay, useCollectionView } from "@/api/collection-queries";
import { usePageDocument } from "@/api/content-queries";
import type { KnownItem } from "../known-item";
import { LoadError } from "../LoadError";
import { PageHeading } from "../PageHeading";
import { PageIssues } from "../PageIssues";
import { usePlaceholders } from "../page-loading";
import { seededLengths } from "../placeholder-shapes";
import { tabPart, useTabChoice } from "../tab-places";
import { viewNameQuoted } from "../reason-sentence";
import { TextSkeleton } from "../TextSkeleton";
import { holdsItems } from "../upload/picked-files";
import { UploadDropOverlay } from "../upload/UploadDropOverlay";
import { useUploadDrop } from "../upload/use-upload-drop";
import { pageViewportClass } from "../viewport";
import { useWorkspace } from "../workspace-context";
import { CollectionTable } from "./CollectionTable";
import { CollectionText } from "./CollectionText";
import { ViewTabs, viewTabId } from "./ViewTabs";

/** The view each tab's Collection shows, by name. */
const shownViews = tabPart<string>();

/** Number of placeholder rows to show while the Collection loads. */
const PLACEHOLDER_ROWS = 6;

/**
 * Each workspace tab remembers the selected view. Show the first view if none is selected or the
 * saved view is gone. If the selected view fails to load, keep the page text and any available tabs
 * visible. Upload dropped files to the Collection folder.
 */
export function CollectionMode({
  item,
  known = null,
  scrollRef,
  onModeChange,
}: {
  item: ItemSummary | null;
  known?: KnownItem | null;
  /** The page's scrolling element. */
  scrollRef: RefObject<HTMLDivElement | null>;
  onModeChange(mode: ItemMode): void;
}) {
  const { nest } = useWorkspace();
  const id = useId();
  const path = item?.path ?? "";
  const pageId = item?.id ?? null;
  // An empty selection means the first view.
  const [chosen, choose] = useTabChoice(shownViews, item && (item.id ?? item.path));
  const drop = useUploadDrop(() => (item && holdsItems(item) ? { folder: item } : null));
  const today = localDay(new Date());
  const read = useCollectionView(
    nest.id,
    path,
    { view: chosen || null, today },
    { enabled: item !== null, id: pageId },
  );
  // If the selected view fails to load, fetch the first view to get the list of tabs.
  const readsFirst = Boolean(chosen) && read.isError && !read.data;
  const first = useCollectionView(
    nest.id,
    path,
    { view: null, today },
    { enabled: item !== null && readsFirst, id: pageId },
  );
  const page = usePageDocument(nest.id, path, { enabled: item !== null, id: pageId });
  const viewGone =
    Boolean(chosen) && read.error instanceof ApiError && read.error.code === "unknown-view";
  useEffect(() => {
    if (viewGone) choose("");
  });
  const placeholders = usePlaceholders(
    item === null ||
      read.isPending ||
      page.isPending ||
      viewGone ||
      (readsFirst && first.isPending),
  );
  const answer = read.data;
  // Use the Collection details from the selected view or, if necessary, the first view.
  const collection = answer ?? (readsFirst ? first.data : undefined);
  const issues = collection
    ? [
        ...(page.data?.metadata.issues ?? []).map(({ message }) => message),
        ...[...collection.issues, ...(collection.collection?.issues ?? [])]
          .filter(({ viewOpens }) => !viewOpens)
          .map(viewNameQuoted),
      ]
    : [];
  // Select the new tab immediately while its rows load.
  const active = collection?.views.some(({ name }) => name === chosen)
    ? chosen
    : collection?.view.name;

  return (
    // Capture file drops before the editor or a table cell handles them so the files upload to the
    // Collection folder.
    <article className={pageViewportClass} {...drop.captureHandlers}>
      {item?.title == null ? null : (
        <PageHeading
          item={{ ...item, title: item.title }}
          writable={page.data?.writable !== false}
        />
      )}
      <div className="mt-[var(--content-title-gap)]">
        {placeholders ? (
          <CollectionPlaceholder seed={known?.seed ?? ""} />
        ) : !item || (!collection && !page.data) ? (
          <LoadError subject="Collection" error={read.error} onRetry={() => void read.refetch()} />
        ) : (
          <>
            <PageIssues messages={issues} />
            {page.data ? (
              <CollectionText item={item} document={page.data} onModeChange={onModeChange} />
            ) : (
              <LoadError subject="Page" error={page.error} onRetry={() => void page.refetch()} />
            )}
            <div className="mt-5 first:mt-0">
              {collection ? (
                <>
                  <ViewTabs
                    id={id}
                    panelId={`${id}-view`}
                    views={collection.views}
                    active={active ?? ""}
                    onChange={choose}
                  />
                  <div
                    id={`${id}-view`}
                    role="tabpanel"
                    aria-labelledby={viewTabId(
                      id,
                      collection.views.findIndex(({ name }) => name === active),
                    )}
                  >
                    {answer ? (
                      <CollectionTable
                        // A new column being named is this view's.
                        key={answer.view.name}
                        id={item.id}
                        path={item.path}
                        title={item.title ?? item.name}
                        writable={page.data?.writable === true}
                        run={answer}
                        scrollRef={scrollRef}
                      />
                    ) : (
                      <LoadError
                        subject="View"
                        error={read.error}
                        onRetry={() => void read.refetch()}
                        className="mt-4"
                      />
                    )}
                  </div>
                </>
              ) : (
                <LoadError
                  subject="Collection"
                  error={read.error}
                  onRetry={() => void read.refetch()}
                />
              )}
            </div>
          </>
        )}
      </div>
      {drop.target ? (
        <UploadDropOverlay area={scrollRef.current} folderName={drop.target.name} highlight />
      ) : null}
    </article>
  );
}

/** A table's shape while its Collection loads: a tab, then rows with a title each. */
function CollectionPlaceholder({ seed }: { seed: string }) {
  return (
    <div aria-hidden="true">
      <div className="border-border text-ui-base flex h-10 items-center border-b px-2.5">
        <TextSkeleton length={8} />
      </div>
      <Table className="text-ui-base">
        <TableBody>
          {seededLengths(seed, PLACEHOLDER_ROWS, 8, 24).map((length, index) => (
            <tr key={index}>
              <td className="border-border h-(--control-height) border-b px-2.5">
                <TextSkeleton length={length} />
              </td>
            </tr>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
