import type { ItemSummary, TextRead } from "@nido/core/content-contract";
import type { editor as MonacoEditor } from "monaco-editor";
import { lazy, Suspense } from "react";
import { useItemText } from "@/api/content-queries";
import { Button } from "@nido/ui";
import { formatItemSize, sourcePath } from "./item-labels";
import { usePlaceholders } from "./page-loading";
import { LoadError } from "./LoadError";
import { FileCard } from "./preview/FileCard";
import { loadSourceViewer } from "./source-viewer-loader";
import type { KnownItem } from "./known-item";
import {
  MAX_SOURCE_LINES,
  SourceViewerPlaceholder,
  sourcePlaceholderLines,
} from "./SourceViewerPlaceholder";
import { tabPart, useTabChoice, useTabPart } from "./tab-places";
import { viewportClass } from "./viewport";
import { useWorkspace } from "./workspace-context";
import { useEntryFor } from "./trash/trashed-place";

/** Where each tab's text was left in Source: its cursor, selection and scroll. */
const sourcePlaces = tabPart<MonacoEditor.ICodeEditorViewState>();
/** The large file each tab's Source was opened anyway for, by its path. */
const openedAnyway = tabPart<string>();

const SourceViewer = lazy(() =>
  loadSourceViewer().then((module) => ({ default: module.SourceViewer })),
);

function getSourceLanguage(item: ItemSummary) {
  const lower = item.name.toLowerCase();
  if (item.kind === "page" || /\.mdx?$/.test(lower)) return "markdown";
  if (/\.tsx?$/.test(lower)) return "typescript";
  if (/\.jsx?$/.test(lower)) return "javascript";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".html")) return "html";
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".sh")) return "shell";
  return "plaintext";
}

/** Match Core's 1,048,576 bytes per MB so the displayed limit agrees with Settings. */
const settingMegabytes = (bytes: number) =>
  new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: "megabyte",
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(bytes / 1_048_576);

/** Why a file's text isn't shown, from the read's size and the limits it was read with. */
function notShownMessage(read: Exclude<TextRead, { kind: "text" }>) {
  const size = formatItemSize(read.size);
  switch (read.kind) {
    case "large":
      return `This file is over the warning limit (${settingMegabytes(read.limits.warnAboveBytes)}). Opening it may be slow.`;
    case "too-large":
      // "in Nido" tells Nido apart from the apps the file can be downloaded to.
      return `Unable to open this file in Nido: it's ${size}, over the Download-only limit (${settingMegabytes(read.limits.downloadOnlyAboveBytes)}).`;
    case "binary":
      return "This file isn't text.";
  }
}

/** Each line's length, as Monaco shows them: a trailing newline starts a last, empty line. */
const lineLengths = (text: string) => text.split("\n", MAX_SOURCE_LINES).map((line) => line.length);

/** Source's box while its text or Monaco loads, which counts as loading for the page. */
function SourceLoading({ lines }: { lines: readonly number[] }) {
  usePlaceholders(true);
  return <SourceViewerPlaceholder lines={lines} />;
}

/**
 * A file's text, read-only in Monaco. A large file waits for Open anyway; one too large to open, or
 * one that isn't text, gets the file card with Download. While the file loads (`item` null), its
 * shape shows from what's `known`. Its title, for screen readers only, waits for `title`.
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

  return (
    <div className={viewportClass}>
      {title !== null ? <h1 className="sr-only">{title}</h1> : null}
      {placeholders || loading ? (
        <SourceLoading
          lines={sourcePlaceholderLines(known?.seed ?? "", item?.size ?? known?.size ?? null)}
        />
      ) : read.isError ? (
        <LoadError subject="file" error={read.error} onRetry={() => void read.refetch()} />
      ) : read.data.kind === "text" ? (
        <Suspense fallback={<SourceLoading lines={lineLengths(read.data.text)} />}>
          <SourceViewer
            source={read.data.text}
            language={getSourceLanguage(item)}
            place={tabPlace}
          />
        </Suspense>
      ) : (
        <FileCard
          item={item}
          downloadPath={path}
          message={notShownMessage(read.data)}
          actions={
            read.data.kind === "large" ? (
              <Button onClick={() => setForcedPath(path)}>Open anyway</Button>
            ) : null
          }
        />
      )}
    </div>
  );
}
