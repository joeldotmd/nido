import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import {
  SOURCE_FONT_SIZE,
  SOURCE_LINE_HEIGHT,
  SOURCE_PADDING_TOP,
  sourceLinesThatFit,
} from "./source-viewer-metrics";
import { usePageLoading } from "./page-loading";
import { seededLengths } from "./placeholder-shapes";
import { TextSkeleton } from "./TextSkeleton";

/** About a line of code, in bytes, for how many lines a file's size makes. */
const BYTES_PER_LINE = 40;

/**
 * Use a seed to vary line lengths and include blank lines. Fill the window unless the file size
 * in bytes suggests fewer lines. Allow for a trailing newline, which makes the editor show
 * a second, empty line even for a single line of code.
 */
export function sourcePlaceholderLines(seed: string, size: number | null): number[] {
  const fit = sourceLinesThatFit();
  const count = size === null ? fit : Math.min(fit, Math.ceil(size / BYTES_PER_LINE) + 1);
  return seededLengths(seed, count, 0, 64).map((length, index) =>
    index === count - 1 && size !== null ? 0 : length < 8 ? 0 : length,
  );
}

/**
 * While the text or editor loads, match line lengths, font, size, line height, and spacing so
 * the text lands in place. Use the total line count when known to size the line numbers.
 * Without `wrap`, long lines extend past the edge.
 */
export function SourceViewerPlaceholder({
  lines,
  total = lines.length,
  wrap = true,
}: {
  lines: readonly number[];
  total?: number;
  wrap?: boolean;
}) {
  const { shown } = usePageLoading();
  return (
    <div
      aria-hidden="true"
      className="nido-source-viewer bg-canvas relative h-full overflow-hidden"
      style={
        {
          fontFamily: "var(--font-editor-family)",
          fontSize: SOURCE_FONT_SIZE,
          lineHeight: `${SOURCE_LINE_HEIGHT}px`,
          paddingTop: SOURCE_PADDING_TOP,
          "--source-digits": `${String(total).length}ch`,
        } as CSSProperties
      }
    >
      {/* Divider between line numbers and text. */}
      <div className="border-divider absolute inset-y-0 left-0 w-(--source-gutter) border-r" />
      {lines.map((length, index) => (
        <div key={index} className="flex">
          {/* As CSS content, like the placeholders' text, so find in page skips it. */}
          <span
            data-line={index + 1}
            className={cn(
              "text-muted-foreground/60 w-(--source-gutter) shrink-0 pr-[calc(var(--source-numbers-end)+1px)] text-right select-none before:content-[attr(data-line)]",
              !shown && "invisible",
            )}
          />
          <span
            className={cn(
              "min-w-0 px-(--source-text-gap)",
              wrap ? "whitespace-pre-wrap" : "whitespace-pre",
            )}
          >
            {length > 0 ? <TextSkeleton length={length} /> : null}
          </span>
        </div>
      ))}
    </div>
  );
}
