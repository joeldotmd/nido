import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TextSkeleton } from "./TextSkeleton";

/**
 * A page's title, after `children` such as an icon. While `title` is null, a placeholder `length`
 * characters long sits in the same box: a `div`, not an empty heading.
 */
export function PageTitle({
  title,
  length,
  className,
  children,
}: {
  title: string | null;
  length: number;
  className?: string;
  children?: ReactNode;
}) {
  const titleClass = cn("nido-page-title", className);
  if (title === null) {
    return (
      <div className={titleClass}>
        {children}
        {/* Its own span, so in a flex title the placeholder stays inline: one band per line. */}
        <span className="min-w-0">
          <TextSkeleton length={length} />
        </span>
      </div>
    );
  }
  return (
    <h1 className={titleClass}>
      {children}
      {title}
    </h1>
  );
}
