import { Skeleton } from "@nido/ui";
import { cn } from "@/lib/utils";

const labelWidths = ["w-28", "w-36", "w-24", "w-32", "w-20", "w-28"] as const;

/** Sidebar rows of icon and name, in place of a folder listing that is still loading. */
export function SidebarRowsSkeleton({
  label,
  rows = labelWidths.length,
  className,
}: {
  label: string;
  rows?: number;
  className?: string;
}) {
  return (
    <div role="status" aria-label={label} aria-busy="true" className={className}>
      {labelWidths.slice(0, rows).map((width, index) => (
        <div
          key={index}
          className="flex min-h-(--nav-row-height) items-center gap-(--tree-row-gap) px-(--nav-row-padding-x)"
        >
          <Skeleton className="rounded-small size-4 shrink-0" />
          <Skeleton className={cn("h-2.5", width)} />
        </div>
      ))}
    </div>
  );
}
