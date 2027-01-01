import { cn, Skeleton, UiIcon } from "@nido/ui";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import {
  type FileActions,
  spokenName,
  SquareFace,
  type SquareFile,
  squareShape,
  StillSquare,
  TypeTag,
  WithName,
} from "./Attachments";

/** Limit the tile's longer side to three times its shorter side. The whole picture still fits. */
const LONGEST = 3;
/** Use portrait A4 proportions when the first page's size is unknown. */
const UPRIGHT_PAGE = 1 / Math.SQRT2;

const hasPicture = ({ kind, path, picture }: SquareFile) =>
  kind !== "file" && (Boolean(path) || picture !== undefined);

/** Use the stored dimensions to reserve space before the preview loads. */
function tileRatio(file: SquareFile): number {
  const { kind, dimensions } = file;
  if (!hasPicture(file)) return 1;
  if (dimensions) {
    return Math.min(LONGEST, Math.max(1 / LONGEST, dimensions.width / dimensions.height));
  }
  // Older messages lack dimensions, and a PDF preview may still be rendering at send time.
  return kind === "pdf" ? UPRIGHT_PAGE : 1;
}

/** A picture or PDF page sent alone can be up to 280px tall. */
function aloneHeight(file: SquareFile): number {
  const { kind, dimensions } = file;
  if (!dimensions || kind === "pdf") return 280;
  // Only enlarge pictures shorter than 72px so they're easy to see and click.
  const own = Math.max(dimensions.height, dimensions.width / tileRatio(file));
  return Math.min(280, Math.max(72, own));
}

/**
 * Use the minimum row height to fit as many files as possible in each row.
 * Distribute extra width in proportion to each tile's aspect ratio so all tiles stay equally tall.
 */
const tileStyle = (ratio: number): CSSProperties => ({
  aspectRatio: ratio,
  // `width` lets the message shrink to fit its files. `flex` sizes each tile within the row.
  width: `calc(var(--row-high) * ${ratio})`,
  flex: `${ratio * 100} 1 calc(var(--row-low) * ${ratio})`,
  maxWidth: `min(100%, calc(var(--row-high) * ${ratio}))`,
});

const tileShape = cn(
  squareShape,
  // Overlay the border so it doesn't change the space available for the picture.
  "size-auto min-w-0 shrink border-0 after:pointer-events-none after:absolute after:inset-0 after:rounded-choice-card after:border after:border-border focus-visible:after:border-ring",
);

/** Show the whole picture or page, or a file icon and name if no preview is available. */
function TileFace({ file, src }: { file: SquareFile; src?: string }) {
  // A picture can fail to load, such as after its file moves.
  const [broken, setBroken] = useState<string | null>(null);
  if (file.drawing) return <Skeleton className="absolute inset-0 rounded-none" />;
  const pictured = file.kind !== "file" && src !== undefined && src !== broken;
  return (
    <>
      {pictured ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setBroken(src)}
          className="pointer-events-none absolute inset-0 size-full object-contain"
        />
      ) : (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 overflow-hidden px-2">
          <UiIcon icon="nido.page" size={28} className="text-muted-foreground shrink-0" />
          <span className="text-ui-xs text-foreground line-clamp-2 max-w-full text-center wrap-anywhere">
            {file.name}
          </span>
        </span>
      )}
      {file.kind === "pdf" ? <TypeTag file={file} /> : null}
    </>
  );
}

/** The nearest ancestor with vertical scrolling, or null for the window. */
function scrollArea(element: Element): Element | null {
  for (let area = element.parentElement; area; area = area.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(area).overflowY)) return area;
  }
  return null;
}

/** Requests a sent PDF's first page when its tile nears the screen. */
function PdfFace({
  file,
  path,
  pdfPicture,
}: {
  file: SquareFile;
  path: string;
  pdfPicture: FileActions["pdfPicture"];
}) {
  const place = useRef<HTMLSpanElement>(null);
  const [done, setDone] = useState<{ path: string; picture: string | null } | null>(null);
  useEffect(() => {
    if (!place.current) return;
    const stop = new AbortController();
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void pdfPicture(path, stop.signal).then((picture) => {
          if (!stop.signal.aborted) setDone({ path, picture });
        });
      },
      // Measure the 400px margin from the chat's visible edges when it scrolls inside the window.
      { root: scrollArea(place.current), rootMargin: "400px" },
    );
    observer.observe(place.current);
    return () => {
      observer.disconnect();
      stop.abort();
    };
  }, [path, pdfPicture]);
  const picture = done?.path === path ? done.picture : undefined;
  return (
    <span ref={place} className="absolute inset-0">
      <TileFace file={{ ...file, drawing: picture === undefined }} src={picture ?? undefined} />
    </span>
  );
}

function rowHeight(height: number): CSSProperties {
  const variables: Record<`--${string}`, string> = {
    "--row-high": `${height}px`,
    "--row-low": `${height}px`,
  };
  return variables;
}

/**
 * Sent and waiting messages show files in order, in as few rows as possible.
 * A single preview can be taller. If the message includes a picture or PDF page,
 * other files match their row's height and show an icon and filename.
 * Otherwise, each file shows its type in a 72px square.
 * Click a file saved in the Nest to open it.
 */
export function MessageFiles({
  files,
  actions,
}: {
  files: readonly SquareFile[];
  actions?: FileActions;
}) {
  const small = !files.some(hasPicture);
  const [first] = files;
  const alone =
    first !== undefined && files.length === 1 && hasPicture(first) ? aloneHeight(first) : null;
  return (
    <div
      style={alone === null ? undefined : rowHeight(alone)}
      className={cn(
        "flex max-w-full flex-wrap items-start justify-end gap-1.5",
        alone === null &&
          "[--row-high:150px] [--row-low:110px] max-sm:[--row-high:140px] max-sm:[--row-low:105px]",
      )}
    >
      {files.map((file, place) => {
        const { path } = file;
        const style = small ? undefined : tileStyle(tileRatio(file));
        const shape = small ? squareShape : tileShape;
        const Face = small ? SquareFace : TileFace;
        if (!actions || !path) {
          return (
            <StillSquare key={place} file={file} className={shape} style={style}>
              <Face file={file} src={file.picture} />
            </StillSquare>
          );
        }
        return (
          <WithName key={place} file={file}>
            <button
              type="button"
              aria-label={spokenName(file)}
              className={cn(shape, "cursor-pointer")}
              style={style}
              onClick={(event) => actions.openFile(path, event)}
              onAuxClick={(event) => {
                if (event.button === 1) actions.openFile(path, event);
              }}
              onMouseDown={(event) => {
                // The middle button would start the browser's autoscroll.
                if (event.button === 1) event.preventDefault();
              }}
            >
              {file.kind === "pdf" ? (
                <PdfFace file={file} path={path} pdfPicture={actions.pdfPicture} />
              ) : (
                <Face file={file} src={actions.fileUrl(path)} />
              )}
            </button>
          </WithName>
        );
      })}
    </div>
  );
}
