import type { TrashListItem } from "@nido/core/content-contract";
import { trashTimeLeft } from "@nido/core/trash-text";
import { Link } from "@tanstack/react-router";
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  UiIcon,
} from "@nido/ui";
import type { ContentsPlaceholder } from "../contents-placeholders";
import { ItemIcon } from "../ItemIcon";
import { ItemIconSkeleton } from "../ItemIconSkeleton";
import { formatItemDate, formatItemSize, itemLocation } from "../item-labels";
import { TextSkeleton } from "../TextSkeleton";
import { useNewTabLink } from "../open-item";
import { useMediaQuery } from "../use-media-query";
import { useMinuteClock } from "../use-minute-clock";
import { trashedTabKey, useWorkspace } from "../workspace-context";
import type { NidoContentKind } from "../workspace-types";
import { TrashRowContextMenu, TrashRowMenu } from "./TrashRowMenu";

/** Phones, below the `sm` breakpoint, get a row per entry with one line under its name. */
const PHONE = "(max-width: 639px)";

/** The icon a trashed item had in the lists. */
export function trashEntryKind(entry: Pick<TrashListItem, "kind" | "role">): NidoContentKind {
  switch (entry.kind) {
    case "page":
      return entry.role === "project" ? "project" : "page";
    case "container":
      return "container";
    case "reference":
    case "invalid-reference":
      return "reference";
    default:
      return "file";
  }
}

/** Where an entry was, as the lists write a folder; "Unknown" when its record is damaged. */
export function trashEntryLocation(entry: TrashListItem, nestName: string): string {
  return entry.path === null ? "Unknown" : itemLocation(entry.path, nestName);
}

type RowProps = {
  entry: TrashListItem;
  nestName: string;
  /** Now, for the time left; null when items stay until deleted and no time is shown. */
  now: Date | null;
  restoring: boolean;
  onRestore(entry: TrashListItem): void;
  onDelete?(entry: TrashListItem, returnFocus: HTMLElement | null): void;
};

/** Shows "Restore"; a screen reader hears which item, "Restore boarding-pass.pdf". */
function RestoreButton({
  name,
  restoring,
  onRestore,
}: {
  name?: string;
  restoring: boolean;
  onRestore(): void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={name === undefined ? undefined : `Restore ${name}`}
      disabled={restoring}
      onClick={onRestore}
    >
      <UiIcon icon="ui.action.restore" />
      Restore
    </Button>
  );
}

/**
 * The time an entry has left: "13d", read to screen readers as "13 days", or "—" when it has none.
 * `left` adds " left" after a time that isn't up yet.
 */
function TimeLeft({ entry, now, left }: { entry: TrashListItem; now: Date; left?: boolean }) {
  const time = trashTimeLeft(entry.expiresAt, now);
  if (!time) return "—";
  return (
    <>
      <span aria-hidden>{time.text}</span>
      <span className="sr-only">{time.spoken}</span>
      {left && !time.overdue && " left"}
    </>
  );
}

/**
 * Opens a trashed item, read-only, in a tab on its entry: the current tab, or a new one on
 * Ctrl+click, ⌘+click, a middle-click, "Open in new tab", or every time with `editor.openInNewTab`
 * on.
 */
function useEntryLink(entry: TrashListItem) {
  const { nestParam } = useWorkspace();
  const destination = {
    to: "/n/$nest/trash/$entryId",
    params: { nest: nestParam, entryId: entry.id },
  } as const;
  return { destination, ...useNewTabLink({ id: trashedTabKey(entry.id) }, destination) };
}

/** The item's icon and name, a link that covers its row. */
function Name({ entry, link }: { entry: TrashListItem; link: ReturnType<typeof useEntryLink> }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <ItemIcon kind={trashEntryKind(entry)} name={entry.name} />
      <Link
        {...link.destination}
        {...link.handlers}
        className="truncate font-medium outline-none after:absolute after:inset-0 focus-visible:underline"
      >
        {entry.name}
      </Link>
    </div>
  );
}

function TableEntry({ entry, nestName, now, restoring, onRestore, onDelete }: RowProps) {
  const restore = () => onRestore(entry);
  const remove = onDelete && ((returnFocus: HTMLElement | null) => onDelete(entry, returnFocus));
  const link = useEntryLink(entry);
  const location = trashEntryLocation(entry, nestName);
  return (
    <TrashRowContextMenu
      disabled={restoring}
      onOpenInNewTab={link.openInNewTab}
      onRestore={restore}
      onDelete={remove}
    >
      <TableRow className="relative h-(--contents-row-height)" data-entry={entry.id}>
        <TableCell className="pl-3">
          <Name entry={entry} link={link} />
        </TableCell>
        {/* No width of its own: a long location ends in "…", so Restore stays in view. */}
        <TableCell className="text-ui-base text-muted-foreground max-w-0">
          <span className="block truncate" title={location}>
            {location}
          </span>
        </TableCell>
        <TableCell className="text-ui-base text-muted-foreground">
          {entry.trashedAt === null ? (
            <>
              <span aria-hidden>—</span>
              <span className="sr-only">Date unknown</span>
            </>
          ) : (
            formatItemDate(entry.trashedAt)
          )}
        </TableCell>
        {now && (
          <TableCell className="text-ui-base text-muted-foreground tabular-nums">
            <TimeLeft entry={entry} now={now} />
          </TableCell>
        )}
        <TableCell className="text-ui-base text-muted-foreground">
          {formatItemSize(entry.size)}
        </TableCell>
        <TableCell className="w-0 pr-1 text-right whitespace-nowrap">
          {/* Above the name's link, which covers the row. */}
          <div className="relative flex items-center justify-end gap-1">
            <RestoreButton name={entry.name} restoring={restoring} onRestore={restore} />
            <TrashRowMenu
              disabled={restoring}
              onOpenInNewTab={link.openInNewTab}
              onRestore={restore}
              onDelete={remove}
            />
          </div>
        </TableCell>
      </TableRow>
    </TrashRowContextMenu>
  );
}

function PhoneEntry({ entry, nestName, now, restoring, onRestore, onDelete }: RowProps) {
  const restore = () => onRestore(entry);
  const remove = onDelete && ((returnFocus: HTMLElement | null) => onDelete(entry, returnFocus));
  const link = useEntryLink(entry);
  return (
    <TrashRowContextMenu
      disabled={restoring}
      onOpenInNewTab={link.openInNewTab}
      onRestore={restore}
      onDelete={remove}
    >
      <li
        className="border-border relative flex items-center gap-2 border-b py-2.5"
        data-entry={entry.id}
      >
        <div className="min-w-0 flex-1">
          <Name entry={entry} link={link} />
          {/* Only the location shrinks, so a long one never cuts off the time left. */}
          <p className="text-ui-sm text-muted-foreground flex min-w-0 pl-[calc(var(--file-icon-size)+0.75rem)]">
            <span className="min-w-0 truncate">{trashEntryLocation(entry, nestName)}</span>
            {now && (
              <span className="shrink-0 whitespace-pre" data-time-left>
                {" · "}
                <TimeLeft entry={entry} now={now} left />
              </span>
            )}
          </p>
        </div>
        <div className="relative flex items-center gap-2">
          <RestoreButton name={entry.name} restoring={restoring} onRestore={restore} />
          <TrashRowMenu
            disabled={restoring}
            onOpenInNewTab={link.openInNewTab}
            onRestore={restore}
            onDelete={remove}
          />
        </div>
      </li>
    </TrashRowContextMenu>
  );
}

// About as long as each column's text: "projects / brand", "Jan 1, 2026", "13d" and "2.8 kB".
const LOCATION_LENGTH = 10;
const DATE_LENGTH = 12;
const TIME_LEFT_LENGTH = 3;
const SIZE_LENGTH = 8;

function PlaceholderRow({
  placeholder,
  timeLeft,
}: {
  placeholder: ContentsPlaceholder;
  timeLeft: boolean;
}) {
  const lengths = timeLeft
    ? [LOCATION_LENGTH, DATE_LENGTH, TIME_LEFT_LENGTH, SIZE_LENGTH]
    : [LOCATION_LENGTH, DATE_LENGTH, SIZE_LENGTH];
  return (
    <TableRow className="h-(--contents-row-height) hover:bg-transparent">
      <TableCell className="pl-3">
        <div className="flex min-w-0 items-center gap-3">
          <ItemIconSkeleton kind={placeholder.kind} name={placeholder.name} />
          <span className="truncate font-medium text-transparent">
            <TextSkeleton length={placeholder.nameLength} />
          </span>
        </div>
      </TableCell>
      {lengths.map((length, index) => (
        <TableCell key={index} className="text-ui-base text-muted-foreground">
          <TextSkeleton length={length} />
        </TableCell>
      ))}
      <TableCell className="w-0 pr-1" inert>
        <div className="flex items-center justify-end gap-1">
          <RestoreButton restoring={false} onRestore={() => undefined} />
          <TrashRowMenu disabled={false} onRestore={() => undefined} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/**
 * The Trash's entries in the API's order, newest first and damaged ones last. Time left follows
 * the clock, once a minute. While the list loads, `placeholders` take the rows' place. A damaged
 * entry's location is "Unknown", and its date and time left "—".
 */
export function TrashTable({
  entries = [],
  placeholders,
  nestName,
  timeLeft = true,
  restoring = new Set(),
  onRestore = () => undefined,
  onDelete,
}: {
  entries?: readonly TrashListItem[];
  placeholders?: readonly ContentsPlaceholder[];
  nestName: string;
  /** Whether entries show their time left: false when items stay until deleted ("Never"). */
  timeLeft?: boolean;
  restoring?: ReadonlySet<string>;
  onRestore?(entry: TrashListItem): void;
  /** Deletes the entry for good, after asking; left out of the menus without it. */
  onDelete?(entry: TrashListItem, returnFocus: HTMLElement | null): void;
}) {
  const phone = useMediaQuery(PHONE);
  const clock = useMinuteClock();
  const now = timeLeft ? clock : null;

  if (phone && !placeholders) {
    return (
      <ul aria-label="Trash" className="border-border border-t">
        {entries.map((entry) => (
          <PhoneEntry
            key={entry.id}
            entry={entry}
            nestName={nestName}
            now={now}
            restoring={restoring.has(entry.id)}
            onRestore={onRestore}
            onDelete={onDelete}
          />
        ))}
      </ul>
    );
  }

  return (
    // The placeholders are named by the loading status around them.
    <Table aria-label={placeholders ? undefined : "Trash"} className="text-contents min-w-[720px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {/* Sized so a row fits at 1,280 px with the left panel open, with the widest date. */}
          <TableHead className="w-[38%] min-w-40 pl-3">Name</TableHead>
          <TableHead className="min-w-36">Original location</TableHead>
          {/* Fits "Yesterday, 10:00 AM", the widest date it shows. */}
          <TableHead className="w-44 min-w-44">Moved to trash</TableHead>
          {timeLeft && <TableHead className="w-24 min-w-24">Time left</TableHead>}
          <TableHead className="w-24 min-w-24">Size</TableHead>
          <TableHead className="w-0" aria-label="Actions" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {placeholders
          ? placeholders.map((placeholder, index) => (
              <PlaceholderRow key={index} placeholder={placeholder} timeLeft={timeLeft} />
            ))
          : entries.map((entry) => (
              <TableEntry
                key={entry.id}
                entry={entry}
                nestName={nestName}
                now={now}
                restoring={restoring.has(entry.id)}
                onRestore={onRestore}
                onDelete={onDelete}
              />
            ))}
      </TableBody>
    </Table>
  );
}
