import type { ItemSummary, TextRead } from "@nido/core/content-contract";
import { useLocation } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { useItemText } from "@/api/content-queries";
import { Button } from "@nido/ui";
import { formatItemSize, sourcePath } from "./item-labels";
import { usePlaceholders } from "./page-loading";
import { LoadError } from "./LoadError";
import { FileCard } from "./preview/FileCard";
import { loadSourceViewer } from "./source-viewer-loader";
import { sourceLinesThatFit } from "./source-viewer-metrics";
import type { SourcePlace } from "./SourceViewer";
import type { KnownItem } from "./known-item";
import { SourceViewerPlaceholder, sourcePlaceholderLines } from "./SourceViewerPlaceholder";
import { useAddressSettled } from "./use-address-settled";
import { useWrapLines } from "./use-wrap-lines";
import { tabPart, useTabChoice, useTabPart } from "./tab-places";
import { pageViewportClass } from "./viewport";
import { useWorkspace } from "./workspace-context";
import { useEntryFor } from "./trash/trashed-place";

/** Save the selection and scroll position for each Source tab. */
const sourcePlaces = tabPart<SourcePlace>();
/** The large file each tab's Source was opened anyway for, by its path. */
const openedAnyway = tabPart<string>();

const SourceViewer = lazy(() =>
  loadSourceViewer().then((module) => ({ default: module.SourceViewer })),
);

/** The line `#L12` in the address names, or null. */
const lineOf = (hash: string) => {
  const line = /^L(\d+)/u.exec(hash)?.[1];
  return line === undefined ? null : Number(line);
};

/** Look up the code block language by extension, or by filename if there is no extension. */
function sourceLanguage(item: ItemSummary) {
  const name = item.name.toLowerCase();
  if (item.kind === "page" || name.endsWith(".mdx")) return "markdown";
  return name.slice(name.lastIndexOf(".") + 1);
}

/** Match Core's 1,048,576 bytes per MB so the displayed limit agrees with Settings. */
const settingMegabytes = (bytes: number) =>
  new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: "megabyte",
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(bytes / 1_048_576);

/**
 * Why a file's text isn't shown, from the read's size and the limits it was read with. `reason` has
 * a line for each detail.
 */
function notShown(read: Exclude<TextRead, { kind: "text" }>): { message: string; reason?: string } {
  const size = formatItemSize(read.size);
  switch (read.kind) {
    case "large":
      return {
        message: `This file is over the warning limit (${settingMegabytes(read.limits.warnAboveBytes)}). Opening it may be slow.`,
      };
    case "too-large":
      return {
        message: "File too large.",
        reason: `File size: ${size}\nDownload-only limit: ${settingMegabytes(read.limits.downloadOnlyAboveBytes)}`,
      };
    case "binary":
      return { message: "This file isn't text." };
  }
}

/** Measure the first lines and count all lines, including the empty line after a final newline. */
function linesOf(text: string) {
  const lines = text.split("\n");
  return {
    lines: lines.slice(0, sourceLinesThatFit()).map((line) => line.length),
    total: lines.length,
  };
}

/** Keep the page in its loading state until both the text and the editor are ready. */
function SourceLoading(props: { lines: readonly number[]; total?: number }) {
  usePlaceholders(true);
  return <SourceViewerPlaceholder {...props} wrap={useWrapLines().wrap} />;
}

/**
 * Read-only text fills the panel. Large files wait for Open anyway. Binary files and files over
 * the download-only limit show a file card with Download. While `item` is null, `known` sets the
 * placeholder shape. The screen reader heading appears once `title` is available.
 */
export function SourceMode({
  item,
  title,
  known = null,
}: {
  item: ItemSummary | null;
  title: string | null;
  known?: KnownItem | null;
}) {
  const { nest } = useWorkspace();
  const tabPlace = useTabPart(sourcePlaces, item && (item.id ?? item.path));
  const path = item ? sourcePath(item) : "";
  const settled = useAddressSettled();
  const addressLine = useLocation({ select: ({ hash }) => lineOf(hash) });
  // Until the address is this tab's own, its line may be the next file's.
  const line = settled ? addressLine : undefined;
  // Open anyway holds for this file only, so the next large file asks again; it still holds when
  // the tab shows again.
  const [forcedPath, setForcedPath] = useTabChoice(openedAnyway, item && (item.id ?? item.path));
  const entry = useEntryFor()(path);
  const read = useItemText(nest.id, path, {
    force: forcedPath === path,
    enabled: item !== null,
    entry,
  });
  const loading = item === null || read.isPending;
  const placeholders = usePlaceholders(loading);

  const heading = title !== null ? <h1 className="sr-only">{title}</h1> : null;
  const waiting = placeholders || loading;

  // Check for errors first. A failed reload leaves the old text in `read.data`.
  if (!waiting && read.isError) {
    return (
      <div className={pageViewportClass}>
        {heading}
        <LoadError subject="File" error={read.error} onRetry={() => void read.refetch()} />
      </div>
    );
  }

  if (waiting || !read.data || read.data.kind === "text") {
    return (
      // `WorkspacePage` leaves no room for its own scrollbar when Source fills the panel.
      <div data-fills-area className="relative h-full w-full">
        {heading}
        {waiting || read.data?.kind !== "text" ? (
          <SourceLoading
            lines={sourcePlaceholderLines(known?.seed ?? "", item?.size ?? known?.size ?? null)}
          />
        ) : (
          <Suspense fallback={<SourceLoading {...linesOf(read.data.text)} />}>
            <SourceViewer
              source={read.data.text}
              language={sourceLanguage(item)}
              place={tabPlace}
              line={line}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div className={pageViewportClass}>
      {heading}
      <FileCard
        item={item}
        downloadPath={path}
        {...notShown(read.data)}
        actions={
          read.data.kind === "large" ? (
            <Button onClick={() => setForcedPath(path)}>Open anyway</Button>
          ) : null
        }
      />
    </div>
  );
}
