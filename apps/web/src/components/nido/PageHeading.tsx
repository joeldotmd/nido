import type { ItemSummary } from "@nido/core/content-contract";
import type { ReactNode } from "react";
import { useDataSource } from "@/api/data-source";
import { cn } from "@/lib/utils";
import { useKeptPage } from "./page/kept-page";
import { PageTitle } from "./PageTitle";
import { PageTitleField } from "./PageTitleField";
import { useTrashedPlace } from "./trash/trashed-place";

/**
 * The title of a page in folder form, or of a file in a Collection. Only pages stored as folders
 * have editable titles: it's a heading for a file, and where the page is missing, trashed or
 * read-only (`writable` false), or the server can't move it. `end` is at the end of its line, as
 * wide as the text.
 */
export function PageHeading({
  item,
  writable,
  end,
}: {
  item: ItemSummary & { title: string };
  writable: boolean;
  end?: ReactNode;
}) {
  const { moves } = useDataSource();
  const trashed = useTrashedPlace();
  const kept = useKeptPage();
  const editable =
    item.pageRepresentation === "page-container" && moves && trashed === null && !kept && writable;
  return (
    <div className={cn("group/layout flex items-start gap-2", end && "max-w-4xl")}>
      <div className="min-w-0 flex-1">
        {editable ? (
          <PageTitleField item={item} />
        ) : (
          <PageTitle title={item.title} length={item.title.length} />
        )}
      </div>
      {end}
    </div>
  );
}
