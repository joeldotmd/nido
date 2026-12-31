import { Button, cn, Skeleton, Tooltip, TooltipContent, TooltipTrigger, UiIcon } from "@nido/ui";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { sizeWords } from "../client";
import type { ChatsHost } from "../client";
import type { Attachment } from "../contract";

/** File details for an attachment square. */
export type SquareFile = Pick<Attachment, "name" | "kind"> & {
  size?: number;
  /** Path of a sent file relative to the Nest root. */
  path?: string | null;
  /** URL for a preview available only in this window. */
  picture?: string;
  /** True while a PDF's first page is being drawn. */
  drawing?: boolean;
};

export type FileActions = Pick<ChatsHost, "fileUrl" | "pdfPicture" | "openFile">;

/** A file in the message box. */
export type BoxFile = SquareFile & {
  key: string;
  size: number;
  /** Upload progress from 0 to 1, or null when no upload is in progress. */
  progress: number | null;
  failure: FileProblem | null;
};

/** `not-found` means the server can no longer use this upload. */
export type FileProblem = "too-large" | "upload-failed" | "not-found";

/** Text that follows a file name or a count such as "3 files". */
const problemWords = (mostBytes: number): Record<FileProblem, { one: string; many: string }> => ({
  "too-large": {
    one: `is larger than ${mostBytes / 1_048_576} MB.`,
    many: `are larger than ${mostBytes / 1_048_576} MB.`,
  },
  "upload-failed": { one: "failed to upload.", many: "failed to upload." },
  "not-found": { one: "not found.", many: "not found." },
});

/** Group errors by cause so a screen reader doesn't read a line for each file. */
function problemLines(files: readonly BoxFile[], mostBytes: number): string[] {
  const words = problemWords(mostBytes);
  const names = new Map<FileProblem, string[]>();
  for (const { name, failure } of files) {
    if (failure !== null) names.set(failure, [...(names.get(failure) ?? []), name]);
  }
  return [...names].map(([problem, [first, ...more]]) =>
    more.length === 0
      ? `${first} ${words[problem].one}`
      : `${more.length + 1} files ${words[problem].many}`,
  );
}

/** Use "PDF" for PDFs. Otherwise, show the uppercase extension or "File" if there isn't one. */
function typeLabel({ name, kind }: SquareFile): string {
  if (kind === "pdf") return "PDF";
  return /[^.]\.([^.\s]+)$/.exec(name)?.[1]?.toUpperCase() ?? "File";
}

/** The type and, when known, size of the file, such as "PDF, 3.2 MB". */
function detailWords(file: SquareFile): string {
  const { size } = file;
  if (size === undefined) return typeLabel(file);
  // A few bytes would round to "0 KB".
  return `${typeLabel(file)}, ${sizeWords(size === 0 ? 0 : Math.max(size, 103))}`;
}

const spokenName = (file: SquareFile) => `${file.name}, ${detailWords(file)}`;

const squareShape =
  "bg-muted relative block size-[72px] shrink-0 overflow-hidden rounded-choice-card border outline-none focus-visible:border-ring focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring";

/** Show a preview when available. Otherwise, show a file or error icon with the type in the corner. */
function SquareFace({
  file,
  src,
}: {
  file: SquareFile & Partial<Pick<BoxFile, "progress" | "failure">>;
  src?: string;
}) {
  // A picture can fail to load, such as after its file moves.
  const [broken, setBroken] = useState<string | null>(null);
  // Fade only the picture or icon during uploads so the type and progress bar stay legible.
  const faded = typeof file.progress === "number" && "opacity-50";
  const pictured = file.kind !== "file" && src !== undefined && src !== broken && !file.failure;
  const picture = pictured && (
    <img
      src={src}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setBroken(src)}
      className={cn("pointer-events-none size-full object-cover", faded)}
    />
  );
  if (picture && file.kind !== "pdf") return picture;
  return (
    <>
      {picture ||
        (file.drawing && !file.failure ? (
          <Skeleton className="size-full rounded-none" />
        ) : (
          <span className={cn("flex size-full items-center justify-center pb-3", faded)}>
            {file.failure ? (
              <UiIcon icon="ui.status.error" size={22} className="text-status-error-foreground" />
            ) : (
              <UiIcon icon="nido.page" size={22} className="text-muted-foreground" />
            )}
          </span>
        ))}
      <span className="bg-background/90 text-foreground rounded-corner-label absolute bottom-1 left-1 max-w-[calc(100%-0.5rem)] truncate px-1 text-[10px] leading-4 font-semibold">
        {typeLabel(file)}
      </span>
    </>
  );
}

/**
 * The tooltip shows the file name, type, and size when available. If the file can't be attached,
 * the tooltip shows only the error and can also open on tap.
 */
function WithName({
  file,
  problem,
  children,
}: {
  file: SquareFile;
  problem?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild tapOpens={problem !== undefined}>
        {children}
      </TooltipTrigger>
      <TooltipContent
        side="top"
        // Centering a long error over the first square can push it against the edge of a phone screen.
        align={problem === undefined ? "center" : "start"}
        sideOffset={7}
        className="max-w-64"
      >
        {problem === undefined ? (
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium break-words">{file.name}</span>
            <span className="text-background/75">{detailWords(file)}</span>
          </span>
        ) : (
          <span className="min-w-0 break-words">{problem}</span>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/** Keyboard users can focus the square to read the file name even when the file can't open. */
function StillSquare({
  file,
  problem,
  className,
  ...props
}: { file: SquareFile; problem?: string } & ComponentProps<"div">) {
  return (
    <WithName file={file} problem={problem}>
      <div
        role="group"
        tabIndex={0}
        aria-label={spokenName(file)}
        aria-description={problem}
        className={cn(squareShape, className)}
        {...props}
      />
    </WithName>
  );
}

/** The nearest ancestor with vertical scrolling, or null for the window. */
function scrollArea(element: Element): Element | null {
  for (let area = element.parentElement; area; area = area.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(area).overflowY)) return area;
  }
  return null;
}

/** Requests a sent PDF's first page when its square nears the screen. */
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
    <span ref={place} className="block size-full">
      <SquareFace file={{ ...file, drawing: picture === undefined }} src={picture ?? undefined} />
    </span>
  );
}

/** Click a file in a message to open it if it's saved in the Nest. */
export function MessageFiles({
  files,
  actions,
}: {
  files: readonly SquareFile[];
  actions?: FileActions;
}) {
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {files.map((file, place) => {
        const { path } = file;
        if (!actions || !path) {
          return (
            <StillSquare key={place} file={file}>
              <SquareFace file={file} src={file.picture} />
            </StillSquare>
          );
        }
        return (
          <WithName key={place} file={file}>
            <button
              type="button"
              aria-label={spokenName(file)}
              className={cn(squareShape, "cursor-pointer")}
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
                <SquareFace file={file} src={actions.fileUrl(path)} />
              )}
            </button>
          </WithName>
        );
      })}
    </div>
  );
}

/** Keep these keys across chat switches so screen readers don't repeat old errors. */
const announced = new Set<string>();

/** Announce new errors once. Each square keeps its own description after the alert clears. */
function ProblemAlert({ files, mostBytes }: { files: readonly BoxFile[]; mostBytes: number }) {
  const [latest, setLatest] = useState<readonly BoxFile[]>([]);
  useEffect(() => {
    const failed = files.filter(({ key, failure }) => failure !== null && !announced.has(key));
    if (failed.length === 0) return;
    for (const { key } of failed) announced.add(key);
    setLatest(failed);
  }, [files]);
  // Clear the alert when a file it names is removed. Updating it would repeat the other errors.
  if (!latest.length || !latest.every(({ key }) => files.some((file) => file.key === key))) {
    return null;
  }
  return (
    <p key={latest[0]?.key} role="alert" className="sr-only">
      {problemLines(latest, mostBytes).join(" ")}
    </p>
  );
}

/**
 * Files run left to right above the message text. The row scrolls sideways when full.
 * A failed file's square shows the reason in its tooltip.
 */
export function BoxFiles({
  files,
  mostBytes,
  onRemove,
}: {
  files: readonly BoxFile[];
  mostBytes: number;
  onRemove(key: string): void;
}) {
  const row = useRef<HTMLUListElement>(null);
  const count = useRef(files.length);
  // Scroll to the newest file, and leave the row in place when one is removed.
  useEffect(() => {
    if (row.current && files.length > count.current) {
      row.current.scrollLeft = row.current.scrollWidth;
    }
    count.current = files.length;
  }, [files.length]);

  return (
    <>
      {files.length > 0 ? (
        <ul
          ref={row}
          aria-label="Attached files"
          className="flex gap-1.5 overflow-x-auto overscroll-x-contain px-0.5 pt-0.5 pb-1 [scrollbar-width:none]"
        >
          {files.map((file) => (
            <li key={file.key} className="relative shrink-0">
              <StillSquare
                file={file}
                problem={problemLines([file], mostBytes)[0]}
                aria-busy={file.progress !== null || undefined}
                className={file.failure === null ? undefined : "border-destructive/60"}
              >
                <SquareFace file={file} src={file.picture} />
                {file.progress === null ? null : (
                  <span
                    role="progressbar"
                    aria-label={`Uploading ${file.name}`}
                    aria-valuenow={Math.round(file.progress * 100)}
                    className="bg-muted-foreground/30 absolute inset-x-0 bottom-0 h-[3px]"
                  >
                    <span
                      className="bg-primary block h-full"
                      style={{ width: `${Math.round(file.progress * 100)}%` }}
                    />
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${file.name}`}
                  onClick={(event) => {
                    const item = event.currentTarget.closest("li");
                    const near = item?.nextElementSibling ?? item?.previousElementSibling;
                    near?.querySelector("button")?.focus({ preventScroll: true });
                    onRemove(file.key);
                  }}
                  // Only the small button is visible, but the whole 40px square in the corner is clickable.
                  className="group absolute top-0 right-0 flex size-10 cursor-pointer items-start justify-end p-[3px] outline-none"
                >
                  <span className="bg-background/90 text-foreground group-focus-visible:border-ring group-hover:bg-background rounded-icon-button-sm flex size-5 items-center justify-center border">
                    <UiIcon icon="ui.action.close" size={12} />
                  </span>
                </button>
              </StillSquare>
            </li>
          ))}
        </ul>
      ) : null}
      <ProblemAlert files={files} mostBytes={mostBytes} />
    </>
  );
}

/** The plus button opens the file picker. On phones, it can offer the camera, photos, and files. */
export function AttachButton({ onFiles }: { onFiles(files: File[]): void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className="bg-foreground/8 hover:bg-foreground/12"
            aria-label="Attach files or images"
            onClick={() => input.current?.click()}
          >
            <UiIcon icon="ui.action.add" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" align="start" sideOffset={7}>
          Attach files or images
        </TooltipContent>
      </Tooltip>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="attach-files"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Picking the same file again must count as a change.
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}
