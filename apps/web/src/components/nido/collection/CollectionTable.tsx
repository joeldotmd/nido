import type { FieldType, PageField } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";
import { Table, TableBody, TableHead, TableHeader, UiIcon } from "@nido/ui";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { CollectionRun, ViewItem } from "@/api/collection-queries";
import { seenWith } from "@/api/readings";
import { cn } from "@/lib/utils";
import { AddPropertyMenu } from "../properties/AddProperty";
import { PROPERTY_KINDS } from "../properties/property-kinds";
import { useCssPixels } from "../use-css-pixels";
import { useMediaQuery } from "../use-media-query";
import { usePageVirtualizer } from "../use-page-virtualizer";
import { NewColumnName } from "./NewColumnName";
import { NewItemRow } from "./NewItemRow";
import { TitleCell } from "./TitleCell";
import type { PropertyOwner } from "./use-property-changes";
import { placeOf } from "./use-page-turns";
import { couldnt, quoted } from "./field-sentences";
import { sayNotSaved } from "./say-not-saved";
import { useViewColumns } from "./use-view-columns";
import { ValueCell } from "./ValueCell";

/** Where a title opens its page rather than being edited: a phone, or a screen with no hover. */
const OPENS_TITLES = "(max-width: 639px), (hover: none)";

const HEAD =
  "border-border text-muted-foreground text-ui-sm h-(--control-height) min-w-30 border-y border-r px-2.5 last:border-r-0";
const CELL =
  "border-border group-hover/row:bg-[color-mix(in_oklab,var(--accent)_30%,var(--canvas))] relative h-(--control-height) max-w-80 min-w-30 border-r border-b p-0 whitespace-nowrap last:border-r-0";
const TITLE = "font-medium w-55 max-w-43 min-w-43 sm:max-w-100 sm:min-w-55";

/** A table with only titles is as wide as they need, not the page. */
const TITLE_ALONE = "w-80 min-w-55 max-w-55 sm:max-w-100 sm:min-w-80";
/** The narrow column at the end, under Add property. */
const END = "w-11 min-w-11 px-1.5";
const ADD =
  "text-muted-foreground rounded-choice-preview hover:text-foreground hover:bg-accent data-popup-open:bg-accent data-popup-open:text-foreground focus-visible:ring-ring flex size-7 items-center justify-center outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset max-sm:w-8";

function ColumnHead({
  name,
  icon,
  title = false,
  className,
}: {
  name: string;
  icon: IconRoleId;
  title?: boolean;
  className?: string;
}) {
  return (
    <TableHead scope="col" className={cn(HEAD, title && TITLE, className)}>
      <span className="flex items-center gap-1.5">
        <UiIcon icon={icon} size={15} />
        {name}
      </span>
    </TableHead>
  );
}

/**
 * A Collection's view as a table: a row for each item, its title and the properties the view shows,
 * and New to add one. Titles and values change in their cells, and Add property adds a column. Only
 * the rows on screen are drawn.
 */
export function CollectionTable({
  id,
  path,
  title,
  writable,
  run: { collection, view, run },
  scrollRef,
}: {
  /** The Collection's page ID, null when it has none. */
  id: string | null;
  /** The Collection's folder. */
  path: string;
  title: string;
  /** Whether Nido can write the Collection's page, which has its properties. */
  writable: boolean;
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
  // A property being added: its kind, and its name once that's sent, unless a column has it. Each
  // has its own field, so one can be named while another saves.
  const [adding, setAdding] = useState<{
    id: number;
    type: FieldType;
    name: string | null;
  } | null>(null);
  const adds = useRef(0);
  const nameHead = useRef<HTMLTableCellElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (adding !== null || !refocus.current) return;
    refocus.current = false;
    addButton.current?.focus();
  }, [adding]);
  const stopAdding = (left: boolean) => {
    refocus.current = !left;
    setAdding(null);
  };
  const place = { ...seenWith(run, path), id };
  const viewColumns = useViewColumns({ ...place, title, run: { collection, view } });
  // Keep the name in the header until the saved column appears.
  const naming = adding && !view.show.some((name) => name === adding.name) ? adding : null;
  const hidden = collection?.fields.filter(({ name }) => !view.show.includes(name)) ?? [];
  const alone = view.show.length === 0;
  const titleClass = alone ? TITLE_ALONE : undefined;
  const columns = view.show.length + 1 + (naming ? 1 : 0) + (writable ? 1 : 0);
  const typeOf = (name: string) =>
    collection?.fields.find((field) => field.name === name)?.type ??
    items.flatMap(({ fields }) => fields.find((field) => field.name === name)?.definition ?? [])[0]
      ?.type ??
    "text";

  /** The Collection, unless only the item's own page defines the property. */
  const ownerOf = (name: string, item: ViewItem): PropertyOwner =>
    collection?.fields.some((field) => field.name === name)
      ? { kind: "collection", title, ...place }
      : { kind: "page", title: item.title, ...placeOf(item) };

  return (
    <Table
      className={cn(
        "text-ui-base border-separate border-spacing-0",
        alone ? "w-auto" : "min-w-full",
      )}
    >
      <TableHeader>
        <tr>
          <ColumnHead name="Title" icon="ui.property.title" title className={titleClass} />
          {view.show.map((name) => (
            <ColumnHead key={name} name={name} icon={PROPERTY_KINDS[typeOf(name)].icon} />
          ))}
          {naming ? (
            <TableHead
              key={naming.id}
              ref={nameHead}
              scope="col"
              data-property-area=""
              className={cn(HEAD, "relative")}
            >
              <NewColumnName
                type={naming.type}
                onSave={async (name, left) => {
                  const { id, type } = naming;
                  const head = nameHead.current;
                  if (!view.show.includes(name)) setAdding({ id, type, name });
                  const result = await viewColumns.add(name, type);
                  if (result.saved) {
                    // The field may have gone already, with the focus in it.
                    const { activeElement, body } = document;
                    const stays = activeElement === body || head?.contains(activeElement);
                    refocus.current = !left && stays === true;
                    setAdding((now) => (now?.id === id ? null : now));
                  } else if (!head?.isConnected) {
                    sayNotSaved(couldnt({ what: quoted(name), done: "added" }), result);
                  }
                  return result;
                }}
                onClose={stopAdding}
              />
            </TableHead>
          ) : null}
          {writable ? (
            <TableHead scope="col" data-property-area="" className={cn(HEAD, END)}>
              <AddPropertyMenu
                known={{
                  heading: "Hidden",
                  rows: hidden.map(({ name, type }) => ({
                    label: name,
                    icon: PROPERTY_KINDS[type].icon,
                    hidden: true,
                    onPick: () => void viewColumns.show(name),
                  })),
                }}
                button={addButton}
                align="end"
                className={ADD}
                onNew={(type) => setAdding({ id: (adds.current += 1), type, name: null })}
              >
                <UiIcon icon="ui.action.add" size={15} />
              </AddPropertyMenu>
            </TableHead>
          ) : null}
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
              <td className={cn(CELL, TITLE, titleClass)}>
                <TitleCell item={item} opens={opens} />
              </td>
              {view.show.map((name) => {
                const field: PageField = item.fields.find((own) => own.name === name) ?? {
                  name,
                  definition: collection?.fields.find((known) => known.name === name) ?? null,
                  value: { kind: "empty" },
                };
                return (
                  <td key={name} data-property-area="" className={CELL}>
                    <ValueCell item={item} field={field} owner={ownerOf(name, item)} />
                  </td>
                );
              })}
              {naming ? <td className={CELL} /> : null}
              {writable ? <td className={cn(CELL, END)} /> : null}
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
