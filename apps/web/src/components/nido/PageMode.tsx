import type { ItemSummary, ItemMode, PageDocument } from "@nido/core/content-contract";
import { useEffect, useMemo, type RefObject } from "react";
import { ApiError } from "@/api/api-client";
import {
  AnotherPageAtPath,
  readForAnother,
  useFolder,
  usePageDocument,
} from "@/api/content-queries";
import { parentPath } from "@/lib/nest-path";
import { cn } from "@/lib/utils";
import { LoadError } from "./LoadError";
import { pageDocumentToTiptap } from "./page/page-document-to-tiptap";
import { useKeptPage } from "./page/kept-page";
import { KeptPageContent } from "./page/KeptPageContent";
import { PageEditor } from "./page/PageEditor";
import { type PageSaving } from "./page/use-page-saving";
import { useSaveKey } from "./page/use-save-key";
import type { SaveTarget } from "./save-queue";
import { useLargePage } from "./page/use-large-page";
import { placeOf } from "./collection/use-page-turns";
import { usePageLinks } from "./page/use-page-links";
import type { KnownItem } from "./known-item";
import { PagePlaceholder, pagePlaceholderBlocks } from "./page/PagePlaceholder";
import { usePlaceholders } from "./page-loading";
import { PageHeading } from "./PageHeading";
import { PageIssues } from "./PageIssues";
import { PageProperties } from "./properties/PageProperties";
import { PropertyLayoutMenu } from "./properties/PropertyLayoutMenu";
import { usePageProperties } from "./properties/use-page-properties";
import { usePropertyLayout } from "./properties/use-property-layout";
import { useTrashedPlace } from "./trash/trashed-place";
import { holdsItems } from "./upload/picked-files";
import { UploadDropOverlay } from "./upload/UploadDropOverlay";
import { useUploadDrop } from "./upload/use-upload-drop";
import { useShowHidden } from "./use-show-hidden";
import { pageViewportClass } from "./viewport";
import { useWorkspace } from "./workspace-context";

function PageContent({
  document,
  tabKey,
  target,
  readAgain,
  readAt,
  readOnly,
  name,
}: {
  document: PageDocument;
  tabKey: string;
  target: SaveTarget;
  readAgain(): void;
  readAt: number;
  /** Shown only, never typed in or saved: a trashed Page. */
  readOnly: boolean;
  /** The Page's name. */
  name: string;
}) {
  const links = usePageLinks();
  const content = useMemo(() => pageDocumentToTiptap(document, links), [document, links]);
  const saving: PageSaving = { document, target, name, readAgain, readAt, links };
  useSaveKey(target);
  return (
    <div className="nido-markdown">
      <PageEditor content={content} tabKey={tabKey} saving={readOnly ? null : saving} />
    </div>
  );
}

/**
 * When a page has a title, it appears above the text, in `PageTitleField`, with its properties
 * under it, or a button beside it while they're hidden. The page's text is typed in and saved as it
 * changes, unless Nido can't write the file. `title` is the name a failed save's toast gives it.
 * While `item` is null, the page's shape shows from what's `known`. A page with more blocks than
 * `pages.warnAboveBlocks` waits for Open anyway or opens in Source; without settings, or at 0, none
 * waits. Files dropped on it upload into its folder and don't change it; `scrollRef` is the
 * scrolling element the highlight covers. A trashed Page, and one deleted while it was open, are
 * only shown: nothing typed, saved or dropped.
 */
export function PageMode({
  item,
  title,
  known = null,
  scrollRef,
  onModeChange,
}: {
  item: ItemSummary | null;
  title: string | null;
  known?: KnownItem | null;
  scrollRef?: RefObject<HTMLDivElement | null>;
  onModeChange(mode: ItemMode): void;
}) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const trashed = useTrashedPlace();
  const kept = useKeptPage();
  // Nothing drops on a trashed Page, or on one whose file is gone.
  const droppable = trashed === null && !kept;
  // The folder files dropped on the Page upload into: a folder Page itself, else the folder it's in.
  const inFolder = item !== null && droppable && !holdsItems(item) ? parentPath(item.path) : null;
  const around = useFolder(nest.id, inFolder ?? "", { showHidden, enabled: inFolder !== null });
  const dropFolder = item && holdsItems(item) ? item : (around.data?.parent ?? null);
  const drop = useUploadDrop(() =>
    droppable && dropFolder && holdsItems(dropFolder) ? { folder: dropFolder } : null,
  );
  const read = usePageDocument(nest.id, item?.path ?? "", {
    enabled: item !== null && !kept,
    entry: trashed?.entryId,
    id: item?.id ?? null,
  });
  // A document read here for another Page waits for this Page's own read; if that read fails, the
  // error shows.
  const othersRead = read.data !== undefined && readForAnother(read.data, item?.id ?? null);
  const readsOwn = othersRead && !kept && !(read.error instanceof ApiError);
  // Properties show under the title, for as long as the page can be read where it is. They're read
  // with the text, so the page shows both at once; once it shows, a later read leaves it.
  const propertiesAt = item?.title == null || trashed !== null || kept ? null : item.path;
  const properties = usePageProperties(nest.id, item?.id ?? null, propertiesAt);
  const propertyLayout = usePropertyLayout(item);
  const loading = item === null || read.isPending || readsOwn || properties.isPending;
  const { isFetching, refetch } = read;
  useEffect(() => {
    if (readsOwn && !isFetching) void refetch();
  }, [readsOwn, isFetching, refetch]);
  // A read at the old path can fail, or find another Page there, before the item says where this
  // Page went. Keep showing it until the item, read by ID, tells a move from a delete.
  const goneFromPath =
    !othersRead &&
    item?.id != null &&
    read.data !== undefined &&
    ((read.error instanceof ApiError && read.error.kind === "not-found") ||
      read.error instanceof AnotherPageAtPath);
  const failed = read.isError && !goneFromPath;
  const placeholders = usePlaceholders(loading);
  const largePage = useLargePage(item, failed ? undefined : read.data, onModeChange);

  const { layout, choose, toggle, movesFocus } = propertyLayout;
  const showsProperties = !loading && !failed && propertiesAt !== null;
  const top =
    item?.title == null ? null : (
      <PageHeading
        item={{ ...item, title: item.title }}
        writable={read.data?.writable !== false}
        end={
          showsProperties && properties.data && layout === "hidden" ? (
            <PropertyLayoutMenu
              layout={layout}
              icon="ui.property.layout-full"
              align="end"
              movesFocus={movesFocus}
              className="mt-1 max-sm:-mt-0.5 max-sm:-mr-2.5"
              onLayout={choose}
            />
          ) : null
        }
      />
    );
  const area =
    // A page that can't be read says so itself.
    item?.title == null || !showsProperties ? null : properties.data ? (
      layout === "hidden" ? null : (
        <PageProperties
          // Each page has its own, with what was opened or typed there.
          key={item.id ?? item.path}
          page={{ ...placeOf(item), title: item.title }}
          read={properties.data}
          editable={read.data?.writable !== false}
          layout={layout}
          movesFocus={movesFocus}
          onLayout={choose}
          onToggle={toggle}
        />
      )
    ) : properties.error ? (
      <LoadError
        subject="Page properties"
        error={properties.error}
        onRetry={() => void properties.refetch()}
        className="mt-3.5"
      />
    ) : null;
  const textClass = cn("max-w-4xl", top && "mt-[var(--content-title-gap)]");

  if (kept) {
    return (
      <article className={pageViewportClass}>
        {top}
        <div className={textClass}>{item ? <KeptPageContent item={item} /> : null}</div>
      </article>
    );
  }

  return (
    // Taken before the editor sees it: a file drop there uploads and doesn't change the Page.
    <article className={pageViewportClass} {...drop.captureHandlers}>
      {top}
      {area}
      <div className={textClass}>
        {placeholders || loading ? (
          <PagePlaceholder
            blocks={pagePlaceholderBlocks(known?.seed ?? "", item?.size ?? known?.size ?? null)}
          />
        ) : failed ? (
          <LoadError subject="Page" error={read.error} onRetry={() => void read.refetch()} />
        ) : (
          <>
            <PageIssues messages={read.data.metadata.issues.map(({ message }) => message)} />
            {largePage ?? (
              <PageContent
                document={read.data}
                tabKey={item.id ?? item.path}
                target={{ nestId: nest.id, id: item.id, path: item.path }}
                readAgain={() => void read.refetch()}
                readAt={read.dataUpdatedAt}
                readOnly={trashed !== null}
                name={title ?? item.name}
              />
            )}
          </>
        )}
      </div>
      {drop.target ? (
        <UploadDropOverlay
          area={scrollRef?.current ?? null}
          folderName={drop.target.path === "." ? nest.displayName : drop.target.name}
          highlight
        />
      ) : null}
    </article>
  );
}
