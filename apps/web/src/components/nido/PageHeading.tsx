import type { ItemSummary } from "@nido/core/content-contract";
import { useDataSource } from "@/api/data-source";
import { useKeptPage } from "./page/kept-page";
import { PageTitle } from "./PageTitle";
import { PageTitleField } from "./PageTitleField";
import { useTrashedPlace } from "./trash/trashed-place";

/**
 * The title of a page in folder form, or of a file in a Collection. Only pages stored as folders
 * have editable titles: it's a heading for a file, and where the page is missing, trashed or
 * read-only (`writable` false), or the server can't move it.
 */
export function PageHeading({
  item,
  writable,
}: {
  item: ItemSummary & { title: string };
  writable: boolean;
}) {
  const { moves } = useDataSource();
  const trashed = useTrashedPlace();
  const kept = useKeptPage();
  const editable =
    item.pageRepresentation === "page-container" && moves && trashed === null && !kept && writable;
  return editable ? (
    <PageTitleField item={item} />
  ) : (
    <PageTitle title={item.title} length={item.title.length} />
  );
}
