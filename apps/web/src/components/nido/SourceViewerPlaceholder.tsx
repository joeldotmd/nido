import { cn } from "@/lib/utils";
import {
  SOURCE_FONT_SIZE,
  SOURCE_LINE_HEIGHT,
  SOURCE_LINE_NUMBER_CHARS,
  SOURCE_PADDING_TOP,
  sourceBoxClass,
} from "./source-viewer-metrics";
import { usePageLoading } from "./page-loading";
import { seededLengths, windowHeight } from "./placeholder-shapes";
import { TextSkeleton } from "./TextSkeleton";

/** The most lines the editor's box holds, at its tallest. */
export const MAX_SOURCE_LINES = 36;
/** About a line of code, in bytes, for how many lines a file's size makes. */
const BYTES_PER_LINE = 40;

/**
 * A loading file's line lengths: as many lines as the editor's box holds, seeded by `seed`, some
 * empty, or fewer when `size`, the file's bytes, makes fewer. A trailing newline is a last, empty
 * line, as Monaco shows it, so a one-line file gets two.
 */
export function sourcePlaceholderLines(seed: string, size: number | null): number[] {
  // The box's height, as `sourceBoxClass` sets it.
  const box = Math.max(384, Math.min(0.68 * windowHeight(), 760));
  const fit = Math.min(
    MAX_SOURCE_LINES,
    Math.floor((box - SOURCE_PADDING_TOP) / SOURCE_LINE_HEIGHT),
  );
  const count = size === null ? fit : Math.min(fit, Math.ceil(size / BYTES_PER_LINE) + 1);
  return seededLengths(seed, count, 0, 64).map((length, index) =>
    index === count - 1 && size !== null ? 0 : length < 8 ? 0 : length,
  );
}

// Between the line numbers' room and the text, as Monaco draws it (measured in Chromium).
const NUMBERS_TO_TEXT = "9px";

/**
 * Source's box while its text or Monaco loads: `lines` (each line's length) with their line
 * numbers, in Monaco's font, size, line height and padding, so the text lands where they were.
 */
export function SourceViewerPlaceholder({ lines }: { lines: readonly number[] }) {
  const { shown } = usePageLoading();
  const numbers = `${Math.max(SOURCE_LINE_NUMBER_CHARS, String(lines.length).length)}ch`;
  return (
    <div
      aria-hidden="true"
      className={cn("nido-source-viewer relative overflow-hidden font-mono", sourceBoxClass)}
      style={{
        fontFamily: "var(--font-editor-family)",
        fontSize: SOURCE_FONT_SIZE,
        lineHeight: `${SOURCE_LINE_HEIGHT}px`,
        paddingTop: SOURCE_PADDING_TOP,
      }}
    >
      {/* The gutter's divider, as Monaco's margin has. */}
      <div
        className="border-divider absolute inset-y-0 left-0 border-r"
        style={{ width: `calc(${numbers} + ${NUMBERS_TO_TEXT})` }}
      />
      {lines.map((length, index) => (
        <div key={index} className="flex">
          {/* As CSS content, like the placeholders' text, so find in page skips it. */}
          <span
            data-line={index + 1}
            className={cn(
              "text-muted-foreground/60 shrink-0 text-right select-none before:content-[attr(data-line)]",
              !shown && "invisible",
            )}
            style={{ width: numbers, marginRight: NUMBERS_TO_TEXT }}
          />
          <span className="min-w-0 whitespace-pre-wrap">
            {length > 0 ? <TextSkeleton length={length} /> : null}
          </span>
        </div>
      ))}
    </div>
  );
}
