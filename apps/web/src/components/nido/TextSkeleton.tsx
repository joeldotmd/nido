import type { CSSProperties } from "react";
import { Skeleton } from "@nido/ui";
import { cn } from "@/lib/utils";
import { usePageLoading } from "./page-loading";

/** Word lengths for prose, so a placeholder wraps between words as text does. */
const WORDS = [5, 3, 7, 4, 2, 6, 9, 3, 5, 4, 8, 2, 6];

/** `length` characters: one run for a name, words with spaces for `prose`. */
function placeholderText(length: number, prose: boolean): string {
  if (!prose) return "x".repeat(length);
  let text = "";
  for (let word = 0; text.length < length; word++) {
    if (text) text += " ";
    text += "x".repeat(Math.min(WORDS[word % WORDS.length]!, Math.max(1, length - text.length)));
  }
  return text;
}

/**
 * Stands in for text still loading: as wide as `length` characters of the text around it, with a
 * band on each line it wraps to. The characters are CSS content, so find in page and screen readers
 * never meet them. It's shadcn's `Skeleton` as an inline span. On a loading page it's hidden until
 * the page shows its placeholders, and keeps its space meanwhile.
 */
export function TextSkeleton({
  length,
  prose = false,
  className,
}: {
  length: number;
  prose?: boolean;
  className?: string;
}) {
  const { shown } = usePageLoading();
  return (
    <Skeleton
      asChild
      className={cn(
        "nido-text-skeleton rounded-none bg-transparent",
        !shown && "invisible",
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-slot="text-skeleton"
        data-text={placeholderText(Math.max(1, Math.round(length)), prose)}
      />
    </Skeleton>
  );
}

/**
 * In place of a box still loading, such as an icon or a viewer's frame: shadcn's `Skeleton`, sized
 * by `className`.
 */
export function BoxSkeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  const { shown } = usePageLoading();
  return (
    <Skeleton aria-hidden="true" style={style} className={cn(!shown && "invisible", className)} />
  );
}
