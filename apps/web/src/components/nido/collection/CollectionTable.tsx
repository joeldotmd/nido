import type { FieldType, PageField } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";
import { Table, TableBody, TableHead, TableHeader, UiIcon } from "@nido/ui";
import type { RefObject } from "react";
import type { CollectionRun, ViewItem } from "@/api/collection-queries";
import { seenPath, seenWith } from "@/api/readings";
import { cn } from "@/lib/utils";
import { useCssPixels } from "../use-css-pixels";
import { useMediaQuery } from "../use-media-query";
import { usePageVirtualizer } from "../use-page-virtualizer";
import { NewItemRow } from "./NewItemRow";
import { TitleCell } from "./TitleCell";
import type { PropertyOwner } from "./use-choice-changes";
import { ValueCell } from "./ValueCell";

/** Where a title opens its page rather than being edited: a phone, or a screen with no hover. */
const OPENS_TITLES = "(max-width: 639px), (hover: none)";

const TYPE_ICONS: Record<FieldType, IconRoleId> = {
  text: "ui.property.text",
  number: "ui.property.number",
  checkbox: "ui.property.checkbox",
  date: "ui.property.date",
  "date-time": "ui.property.date-time",
  "date-range": "ui.property.date-range",
  "single-choice": "ui.property.single-choice",
  "multi-choice": "ui.property.multi-choice",
  status: "ui.property.status",
  url: "ui.property.url",
  email: "ui.property.email",
  phone: "ui.property.phone",
};

const HEAD =
  "border-border text-muted-foreground text-ui-sm h-(--control-height) min-w-30 border-y border-r px-2.5 last:border-r-0";
const CELL =
  "border-border group-hover/row:bg-[color-mix(in_oklab,var(--accent)_30%,var(--canvas))] relative h-(--control-height) max-w-80 min-w-30 border-r border-b p-0 whitespace-nowrap last:border-r-0";
/** The title stays in view as the table scrolls sideways, so its cells are opaque. */
const TITLE =
  "bg-canvas sticky left-0 z-1 font-medium w-55 max-w-43 min-w-43 sm:max-w-100 sm:min-w-55 max-sm:shadow-(--pinned-column-shadow)";

function ColumnHead({
  name,
  icon,
  title = false,
}: {
  name: string;
  icon: IconRoleId;
  title?: boolean;
}) {
  return (
    <TableHead scope="col" className={cn(HEAD, title && TITLE)}>
      <span className="flex items-center gap-1.5">
        <UiIcon icon={icon} size={15} />
        {name}
      </span>
    </TableHead>
  );
}

/**
 * A Collection's view as a table: a row for each item, its title and the properties the view shows,
 * and New to add one. Titles and values change in their cells. Only the rows on screen are drawn.
 */
export function CollectionTable({
  id,
  path,
  run: { collection, view, run },
  scrollRef,
}: {
  /** The Collection's page ID, null when it has none. */
  id: string | null;
  /** The Collection's folder. */
  path: string;
  run: CollectionRun;
  /** The page's scrolling element. */
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const opens = useMediaQuery(OPENS_TITLES);
  const rowHeight = useCssPixels("var(--control-height)", 36);
  const { items } = run;
  const { listRef, rows, paddingTop, paddingBottom } = usePageVirtualizer<HTMLTableSectionElement>({
    count: items.length,
    rowHeight,
    scrollRef,
  });
  const columns = view.show.length + 1;
  const typeOf = (name: string) =>
    collection?.fields.find((field) => field.name === name)?.type ??
    items.flatMap(({ fields }) => fields.find((field) => field.name === name)?.definition ?? [])[0]
      ?.type ??
    "text";

  /** The Collection, unless only the item's own page defines the property. */
  const ownerOf = (name: string, item: ViewItem): PropertyOwner =>
    collection?.fields.some((field) => field.name === name)
      ? { kind: "collection", ...seenWith(run, path), id }
      : { kind: "page", ...seenPath(item), id: item.id };

  return (
    <Table className="text-ui-base min-w-full border-separate border-spacing-0">
      <TableHeader>
        <tr>
          <ColumnHead name="Title" icon="ui.property.title" title />
          {view.show.map((name) => (
            <ColumnHead key={name} name={name} icon={TYPE_ICONS[typeOf(name)]} />
          ))}
        </tr>
      </TableHeader>
      <TableBody ref={listRef} data-skipped-rows-height={paddingTop || undefined}>
        {paddingTop > 0 ? (
          <tr aria-hidden="true" style={{ height: paddingTop }}>
            <td colSpan={columns} />
          </tr>
        ) : null}
        {rows.map(({ index }) => {
          const item = items[index];
          if (!item) return null;
          return (
            // By ID, so a title that moves its page keeps the row, and focus in it.
            <tr key={item.id ?? item.path} className="group/row">
              <td className={cn(CELL, TITLE)}>
                <TitleCell item={item} opens={opens} />
              </td>
              {view.show.map((name) => {
                const field: PageField = item.fields.find((own) => own.name === name) ?? {
                  name,
                  definition: collection?.fields.find((known) => known.name === name) ?? null,
                  value: { kind: "empty" },
                };
                return (
                  <td key={name} className={CELL}>
                    <ValueCell item={item} field={field} owner={ownerOf(name, item)} />
                  </td>
                );
              })}
            </tr>
          );
        })}
        {paddingBottom > 0 ? (
          <tr aria-hidden="true" style={{ height: paddingBottom }}>
            <td colSpan={columns} />
          </tr>
        ) : null}
        {items.length === 0 ? (
          <tr>
            <td
              colSpan={columns}
              className="border-border text-muted-foreground h-18 border-b px-2.5"
            >
              No items in this view
            </td>
          </tr>
        ) : null}
        <NewItemRow folder={seenWith(run, path)} columns={columns} />
      </TableBody>
    </Table>
  );
}
