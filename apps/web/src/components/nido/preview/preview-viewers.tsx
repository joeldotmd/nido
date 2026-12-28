import type { ItemSummary, PreviewKind } from "@nido/core/content-contract";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { rawUrl } from "@/api/raw-url";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { useWorkspace } from "../workspace-context";
import { AudioViewer } from "./AudioViewer";
import { FileCard } from "./FileCard";
import { HtmlViewer } from "./HtmlViewer";
import { PdfViewer } from "./PdfViewer";
import { PreviewFrame } from "./PreviewFrame";
import { VideoViewer } from "./VideoViewer";
import { CenteredCard, fileVersion, type Size, type ViewerProps } from "./viewer-common";
import { svgSize } from "./zoom-math";
import { ZoomViewer } from "./ZoomViewer";
import { useEntryFor } from "../trash/trashed-place";
import { useAddressSeen } from "../use-address-seen";

/** The kinds the browser draws in Preview's frame; HTML too, where an API can seal it. */
const FRAMED: ReadonlySet<PreviewKind> = new Set(["image", "svg", "pdf", "video", "audio"]);

export function isFramed(preview: PreviewKind | null, sealedHtml: boolean): boolean {
  return preview !== null && (FRAMED.has(preview) || (sealedHtml && preview === "html"));
}

/**
 * The CSS width that fits `size` in `FitArea`, keeping its proportions. A smaller file keeps its
 * own size unless `enlarge`. Undefined until the file loads, and for a file with no size of its
 * own.
 */
function fittedWidth(size: Size | null, enlarge: boolean): string | undefined {
  if (!size || size.width === 0 || size.height === 0) return undefined;
  const fit = `min(100cqw, 100cqh * ${size.width / size.height})`;
  return enlarge ? fit : `min(${size.width}px, ${fit})`;
}

/** The area a file fits in, 16px in from the frame's edges, with the file centered in it. */
function FitArea({ children }: { children: ReactNode }) {
  return (
    <div className="[container-type:size] absolute inset-4 flex items-center justify-center">
      {children}
    </div>
  );
}

/** How much of an SVG is read for its size: its `<svg>` tag comes first. */
const SVG_HEAD_BYTES = 65_536;

/** The size the browser gives an SVG it can't size, as for a replaced element with none. */
const DEFAULT_SVG_SIZE: Size = { width: 300, height: 150 };

/** The start of a file's text, up to `SVG_HEAD_BYTES`, without reading the rest. */
async function readHead(src: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(src, {
    headers: { Range: `bytes=0-${SVG_HEAD_BYTES - 1}` },
    signal,
  });
  if (!response.ok || !response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let read = 0;
  while (read < SVG_HEAD_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.byteLength;
    text += decoder.decode(value, { stream: true });
  }
  void reader.cancel();
  return text;
}

/**
 * An SVG's size from its own text (`svgSize`), because browsers size one with only a viewBox
 * differently, some as 0 × 0. Undefined while it's read; null when the text doesn't say.
 */
function useSvgSize(src: string | null, version: string): Size | null | undefined {
  const [read, setRead] = useState<{ version: string; size: Size | null } | null>(null);
  useEffect(() => {
    if (src === null) return;
    const controller = new AbortController();
    readHead(src, controller.signal)
      .then((text) => svgSize(text))
      .catch(() => null)
      .then((size) => {
        if (!controller.signal.aborted) setRead({ version, size });
      });
    return () => controller.abort();
  }, [src, version]);
  return read?.version === version ? read.size : undefined;
}

/**
 * Images, and SVGs too: an `<img>` doesn't run an SVG's scripts. An SVG's size comes from its own
 * text, then the browser's size, then 300 × 150, so one with only a viewBox fits like any other. A
 * file the browser can't show gets the file card instead, with Download.
 */
function ImageViewer({ item, src, onDrawn }: ViewerProps) {
  const { snapshot } = useSettings();
  const version = fileVersion(src, item);
  const svg = item.preview === "svg";
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ version: string; size: Size } | null>(null);
  const svgText = useSvgSize(svg ? src : null, version);
  const natural = loaded?.version === version ? loaded.size : null;
  const hasSize = (size: Size | null) => size !== null && size.width > 0 && size.height > 0;
  // Drawn once loaded and, for an SVG, once its own size is read.
  const drawn = natural !== null && (!svg || svgText !== undefined);
  const file: Size | null = !drawn
    ? null
    : svg
      ? (svgText ?? (hasSize(natural) ? natural : DEFAULT_SVG_SIZE))
      : hasSize(natural)
        ? natural
        : null;

  const drawnNow = useEffectEvent(onDrawn);
  useEffect(() => {
    if (drawn) drawnNow();
  }, [drawn, version]);

  if (failed === version) {
    return (
      <CenteredCard>
        <FileCard item={item} message="Unable to preview this image." />
      </CenteredCard>
    );
  }
  return (
    <ZoomViewer
      key={version}
      item={item}
      kind={svg ? "svg" : "image"}
      file={file}
      renderFile={(placement) => (
        <img
          src={src}
          alt={item.name}
          draggable={false}
          onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            setLoaded({ version, size: { width, height } });
          }}
          onError={() => {
            setFailed(version);
            onDrawn();
          }}
          data-transparent={snapshot?.values["preview.transparentImages"] ?? "checkerboard"}
          className={cn("nido-preview-file", placement?.className ?? "block max-h-full max-w-full")}
          style={placement?.style ?? { width: fittedWidth(file, svg) }}
        />
      )}
    />
  );
}

/** Fall back to the file card with the PDF error when available. */
function PdfFileViewer({ item, src, onDrawn }: ViewerProps) {
  const version = fileVersion(src, item);
  const [failed, setFailed] = useState<{ version: string; reason: string | null } | null>(null);
  if (failed?.version === version) {
    return (
      <CenteredCard>
        <FileCard
          item={item}
          message="Unable to show this PDF."
          reason={failed.reason ?? undefined}
        />
      </CenteredCard>
    );
  }
  return (
    <PdfViewer
      key={version}
      item={item}
      src={src}
      onDrawn={onDrawn}
      onFailed={(reason) => {
        setFailed({ version, reason });
        onDrawn();
      }}
    />
  );
}

/** An HTML file run as a sealed page over the whole area (`HtmlViewer`). */
function SealedHtmlViewer({ item, onDrawn }: ViewerProps) {
  return <HtmlViewer item={item} onLoad={onDrawn} />;
}

const viewers: Partial<Record<PreviewKind, (props: ViewerProps) => ReactNode>> = {
  image: ImageViewer,
  svg: ImageViewer,
  pdf: PdfFileViewer,
  audio: AudioViewer,
  video: VideoViewer,
  html: SealedHtmlViewer,
};

/**
 * A file Preview draws (`isFramed`) shows in Preview's frame and calls `onDrawn` once drawn. Any
 * other file, and an HTML file where no API can seal it, as on `/demo`, gets the file card.
 */
export function PreviewViewer({
  item,
  sealedHtml,
  onDrawn,
}: {
  item: ItemSummary;
  sealedHtml: boolean;
  onDrawn(): void;
}) {
  const { nest } = useWorkspace();
  const entryFor = useEntryFor();
  const seen = useAddressSeen(item);
  const Viewer = item.preview && viewers[item.preview];
  if (!Viewer || !isFramed(item.preview, sealedHtml)) {
    return (
      <CenteredCard>
        <FileCard item={item} />
      </CenteredCard>
    );
  }
  return (
    <PreviewFrame name={item.name}>
      <Viewer
        item={item}
        src={rawUrl(nest.id, item.path, { entry: entryFor(item.path), seen })}
        onDrawn={onDrawn}
      />
    </PreviewFrame>
  );
}
