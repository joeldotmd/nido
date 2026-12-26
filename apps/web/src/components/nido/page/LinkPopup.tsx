import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  UiIcon,
} from "@nido/ui";
import { useEffect, useId, useRef } from "react";
import { useItemByPath } from "@/api/content-queries";
import { baseName } from "@/lib/nest-path";
import { ItemIcon } from "../ItemIcon";
import { ItemIconSkeleton } from "../ItemIconSkeleton";
import { MOVE_TO_PANELS } from "../TabMenus";
import { contentKind } from "../item-labels";
import { useWorkspace } from "../workspace-context";

/** Where a link goes, as its popup's top line says it. */
export type LinkPlace =
  | { kind: "web"; href: string }
  | { kind: "item"; path: string }
  | { kind: "heading"; text: string }
  | { kind: "broken"; reason: string };

/** What the popup is placed against: the link's box, under its first line's start. */
export type LinkAnchor = { getBoundingClientRect(): DOMRect; contextElement?: Element };

/** An item's icon, as the sidebar shows it, once the Nest says what kind of item it is. */
export function LinkedItemIcon({ path }: { path: string }) {
  const { nest } = useWorkspace();
  const { data: item } = useItemByPath(nest.id, path);
  if (!item) return <ItemIconSkeleton kind={null} name={null} />;
  return <ItemIcon kind={contentKind(item)} name={item.name} />;
}

/** The popup's top line: where the link goes, or why it goes nowhere. It isn't a button. */
function Place({ place, id }: { place: LinkPlace; id: string }) {
  if (place.kind === "broken") {
    return (
      <div
        id={id}
        className="text-ui-sm text-destructive-text flex w-max max-w-[280px] items-start gap-2 px-2 py-1.5"
      >
        <UiIcon icon="nido.link.broken" className="mt-0.5" />
        <span className="whitespace-normal">{place.reason}</span>
      </div>
    );
  }
  const text =
    place.kind === "web" ? place.href : place.kind === "item" ? baseName(place.path) : place.text;
  return (
    <div
      id={id}
      className="text-ui-sm text-muted-foreground flex max-w-[280px] items-center gap-2 px-2 py-1.5"
    >
      {place.kind === "web" ? <UiIcon icon="nido.link.web" /> : null}
      {place.kind === "heading" ? <UiIcon icon="nido.link.heading" /> : null}
      {place.kind === "item" ? <LinkedItemIcon path={place.path} /> : null}
      {/* A long address ends in "…"; the whole of it shows on hover. */}
      <span className="min-w-0 truncate" title={text}>
        {text}
      </span>
    </div>
  );
}

/**
 * The popup a right-click, a long press or a drag inside a Page's link shows, and a click on a
 * broken link: where the link goes, then Open, Edit and Remove. A link to an item also offers
 * Open in new tab (`onOpenNewTab`) and, but on phones, "Open in…" with the panels a tab's "Move
 * to…" lists (`onOpenIn`). A web link's Open has the new tab icon, as it opens a browser tab; a
 * link within Nido's has an arrow. On a broken link Open is dimmed and the top line gives the
 * reason. Without `onEdit` and `onRemove`, for a link the Page can't change, Edit and Remove
 * aren't offered. Edit opens the Link box (`LinkBox.tsx`). It opens under the link, lined up with
 * its start.
 */
export function LinkPopup({
  place,
  anchor,
  onOpen,
  onOpenNewTab,
  onOpenIn,
  onEdit,
  onRemove,
  onClose,
}: {
  place: LinkPlace;
  anchor: LinkAnchor;
  onOpen: () => void;
  onOpenNewTab?: () => void;
  onOpenIn?: (panel: (typeof MOVE_TO_PANELS)[number]["position"]) => void;
  onEdit?: () => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const placeId = useId();
  const broken = place.kind === "broken";
  // Opened by a click, not from a trigger, so focus goes to the popup here: the arrow keys then
  // move through its items, and Escape closes it.
  const popupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => popupRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    // Not modal: a click on another link closes this popup and opens the link, and a right-click
    // shows that link's popup.
    <DropdownMenu
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownMenuContent
        anchor={anchor}
        align="start"
        // The popup's edge sits a little left of the link, so its icons start near the link's start.
        alignOffset={-8}
        sideOffset={6}
        // Near the window's edge it slides along the link, and keeps this far from the edge, as a
        // select's list does.
        collisionPadding={10}
        aria-labelledby={placeId}
        ref={popupRef}
      >
        <Place place={place} id={placeId} />
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={broken}
          aria-describedby={broken ? placeId : undefined}
          onSelect={onOpen}
        >
          <UiIcon
            icon={
              place.kind === "item" || place.kind === "heading"
                ? "ui.action.open"
                : "ui.action.open-new-tab"
            }
          />
          Open
        </DropdownMenuItem>
        {onOpenNewTab ? (
          <DropdownMenuItem onSelect={onOpenNewTab}>
            <UiIcon icon="ui.action.open-new-tab" />
            Open in new tab
          </DropdownMenuItem>
        ) : null}
        {onOpenIn ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <UiIcon icon="ui.panel.right-toggle" />
              Open in…
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {MOVE_TO_PANELS.map(({ position, label }) => (
                <DropdownMenuItem key={position} onSelect={() => onOpenIn(position)}>
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}
        {onOpenNewTab && (onEdit || onRemove) ? <DropdownMenuSeparator /> : null}
        {onEdit ? (
          <DropdownMenuItem onSelect={onEdit}>
            <UiIcon icon="ui.action.rename" />
            Edit
          </DropdownMenuItem>
        ) : null}
        {onRemove ? (
          <DropdownMenuItem onSelect={onRemove}>
            <UiIcon icon="ui.action.remove-link" />
            Remove
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
