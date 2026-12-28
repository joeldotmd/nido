import type { ItemSummary, ItemMode, PageDocument } from "@nido/core/content-contract";
import { useEffect, useMemo, type RefObject } from "react";
import { ApiError } from "@/api/api-client";
import { useDataSource } from "@/api/data-source";
import {
  AnotherPageAtPath,
  readForAnother,
  useFolder,
  usePageDocument,
} from "@/api/content-queries";
import { parentPath } from "@/lib/nest-path";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, Button } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { InlineCodeText } from "./InlineCodeText";
import { sourcePath } from "./item-labels";
import { LoadError } from "./LoadError";
import { countBlocks, pageDocumentToTiptap } from "./page/page-document-to-tiptap";
import { useKeptPage } from "./page/kept-page";
import { KeptPageContent } from "./page/KeptPageContent";
import { PageEditor } from "./page/PageEditor";
import { type PageSaving } from "./page/use-page-saving";
import { useSaveKey } from "./page/use-save-key";
import type { SaveTarget } from "./save-queue";
import { usePageLinks } from "./page/use-page-links";
import type { KnownItem } from "./known-item";
import { PagePlaceholder, pagePlaceholderBlocks } from "./page/PagePlaceholder";
import { usePlaceholders } from "./page-loading";
import { PageTitle } from "./PageTitle";
import { PageTitleField } from "./PageTitleField";
import { FileCard } from "./preview/FileCard";
import { tabPart, useTabChoice } from "./tab-places";
import { useTrashedPlace } from "./trash/trashed-place";
import { holdsItems } from "./upload/picked-files";
import { UploadDropOverlay } from "./upload/UploadDropOverlay";
import { useUploadDrop } from "./upload/use-upload-drop";
import { useShowHidden } from "./use-show-hidden";
import { viewportClass } from "./viewport";
import { useWorkspace } from "./workspace-context";

const count = new Intl.NumberFormat();

/** The large Page each tab's Page mode was opened anyway for, by its ID, else its path. */
const openedAnyway = tabPart<string>();

/** Each problem with the Page's metadata, such as an ID that isn't valid, above its body. */
function MetadataNotice({ document }: { document: PageDocument }) {
  const { issues } = document.metadata;
  if (issues.length === 0) return null;
  return (
    <Alert role="status" variant="warning" className="mb-[var(--content-block-gap)]">
      <AlertDescription>
        {issues.map((issue, index) => (
          // Every issue here has the same code, so the place in the list tells them apart.
          <p key={index}>
            <InlineCodeText message={issue.message} />
          </p>
        ))}
      </AlertDescription>
    </Alert>
  );
}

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
 * When a page has a title, it appears above the text, in `PageTitleField`. The page's text is
 * typed in and saved as it changes, unless Nido can't write the file. `title` is the name a failed
 * save's toast gives it. While `item` is null, the Page's shape shows from what's `known`. A Page
 * with more blocks than `pages.warnAboveBlocks` waits for Open anyway or opens in Source; without
 * settings, or at 0, none waits. Files dropped on it upload into its folder and don't change it;
 * `scrollRef` is the scrolling element the highlight covers. A trashed Page, and one deleted while
 * it was open, are only shown: nothing typed, saved or dropped.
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
  const { moves } = useDataSource();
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
  const { snapshot } = useSettings();
  const read = usePageDocument(nest.id, item?.path ?? "", {
    enabled: item !== null && !kept,
    entry: trashed?.entryId,
    id: item?.id ?? null,
  });
  // A document read here for another Page waits for this Page's own read; if that read fails, the
  // error shows.
  const othersRead = read.data !== undefined && readForAnother(read.data, item?.id ?? null);
  const readsOwn = othersRead && !kept && !(read.error instanceof ApiError);
  const loading = item === null || read.isPending || readsOwn;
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
  // Open anyway holds for this Page only, so the next large Page asks again. It survives a tab
  // switch and, for a Page with an ID, a move or rename.
  const page = item && (item.id ?? item.path);
  const [forcedPage, setForcedPage] = useTabChoice(openedAnyway, page);
  const warnAbove = snapshot?.values["pages.warnAboveBlocks"] ?? 0;
  // Counted only while the limit can apply: a large Page opened anyway isn't walked again.
  const asks = !failed && read.data !== undefined && warnAbove > 0 && forcedPage !== page;
  const blocks = asks ? countBlocks(read.data.blocks) : 0;
  const tooLarge = asks && blocks > warnAbove;

  // A page in folder form or a file in a Collection has a title; it shows once its item is in.
  // Only pages stored as folders have editable titles. Show a heading if the page is missing,
  // trashed, or read-only, if the server can't move it, or if the title belongs to a file in a
  // Collection.
  const pageTitle = item?.title ?? null;
  const titled = item !== null && pageTitle !== null ? { ...item, title: pageTitle } : null;
  const editable =
    titled?.pageRepresentation === "page-container" &&
    moves &&
    trashed === null &&
    !kept &&
    read.data?.writable !== false;
  const top =
    titled === null ? null : editable ? (
      <PageTitleField item={titled} />
    ) : (
      <PageTitle title={titled.title} length={titled.title.length} />
    );
  const textClass = cn("max-w-4xl", top && "mt-[var(--content-title-gap)]");

  if (kept) {
    return (
      <article className={viewportClass}>
        {top}
        <div className={textClass}>{item ? <KeptPageContent item={item} /> : null}</div>
      </article>
    );
  }

  return (
    // Taken before the editor sees it: a file drop there uploads and doesn't change the Page.
    <article className={viewportClass} {...drop.captureHandlers}>
      {top}
      <div className={textClass}>
        {placeholders || loading ? (
          <PagePlaceholder
            blocks={pagePlaceholderBlocks(known?.seed ?? "", item?.size ?? known?.size ?? null)}
          />
        ) : failed ? (
          <LoadError subject="Page" error={read.error} onRetry={() => void read.refetch()} />
        ) : (
          <>
            <MetadataNotice document={read.data} />
            {tooLarge ? (
              <FileCard
                item={item}
                downloadPath={sourcePath(item)}
                message={`This page has ${count.format(blocks)} blocks, over the warning limit (${count.format(warnAbove)}). Opening it may be slow.`}
                actions={
                  <>
                    <Button onClick={() => setForcedPage(item.id ?? item.path)}>Open anyway</Button>
                    <Button variant="outline" onClick={() => onModeChange("source")}>
                      Open in Source mode
                    </Button>
                  </>
                }
              />
            ) : (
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
