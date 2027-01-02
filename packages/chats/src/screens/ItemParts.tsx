import { cn, Tooltip, TooltipContent, TooltipTrigger, useMenuSurface } from "@nido/ui";
import {
  createContext,
  use,
  type ComponentType,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { lineWords, type ChangedItem, type ChatsHost, type LinkPlaces } from "../client";

/** An item as it is now, in the app's own words and icon. */
export type ShownItem = {
  /** Where it is now, which a moved item's old path leads to. */
  path: string;
  name: string;
  icon: ReactNode;
  /** Its kind, then what else helps, such as its size and last change. Empty until it's read. */
  details: readonly string[];
  /** Whether it's a Page or a Collection; null until it's read. */
  isPage: boolean | null;
  /** Set when nothing is at the path. */
  gone: "in-trash" | "missing" | null;
};

export type ItemLinkActions = Pick<ChatsHost, "openFile" | "itemAddress"> & {
  /** Null while the chat's folder or the Nest's isn't known yet. */
  places: LinkPlaces | null;
  /** Gives the item at `path` to `children`, by its path alone until `read` and the answer came. */
  Item: ComponentType<{
    path: string;
    read: boolean;
    children: (item: ShownItem) => ReactNode;
  }>;
};

/** What links to items in the replies below need; without it they show as plain text. */
export const ItemLinks = createContext<ItemLinkActions | null>(null);

/** A link's props that open the item at `path`, as `ReplyLink` describes. */
export function openOn(actions: ItemLinkActions, path: string, hash = "") {
  const open = (event: MouseEvent) => {
    event.preventDefault();
    actions.openFile(path, event, hash);
  };
  return {
    href: actions.itemAddress(path, hash),
    onClick(event: MouseEvent) {
      if (!event.shiftKey && !event.altKey) open(event);
    },
    onAuxClick(event: MouseEvent) {
      if (event.button === 1) open(event);
    },
    onMouseDown(event: MouseEvent) {
      // The middle button would start the browser's autoscroll.
      if (event.button === 1) event.preventDefault();
    },
  };
}

type Lines = Pick<ChangedItem, "added" | "removed">;

/** A reply that changed a file knows it was there, but not whether it was moved or deleted. */
function goneWords(item: ShownItem, lines: Lines | undefined): string[] {
  if (item.gone === null) return [];
  if (item.gone === "in-trash") return ["In the trash"];
  return [lines ? "Moved or deleted" : "Not found"];
}

export function LineCounts({ lines }: { lines: Lines }) {
  const words = lineWords(lines);
  return (
    <>
      <span aria-hidden="true">{words.shown}</span>
      <span className="sr-only">{words.spoken}</span>
    </>
  );
}

/** `parts` and the lines changed, with dots between them. */
function DetailLine({ parts, lines }: { parts: readonly string[]; lines?: Lines }) {
  return (
    <>
      {parts.join(" · ")}
      {parts.length > 0 && lines ? " · " : null}
      {lines ? <LineCounts lines={lines} /> : null}
    </>
  );
}

/** A tooltip over a reply, on the same surface as menus. */
export function TipContent({ children }: { children: ReactNode }) {
  const surface = useMenuSurface();
  return (
    <TooltipContent
      {...surface}
      side="top"
      align="start"
      sideOffset={6}
      collisionPadding={8}
      className={cn(
        "max-w-[min(24rem,calc(100vw-1rem))] border-(length:--menu-border-width) border-(--menu-edge) shadow-(--menu-shadow)",
        surface.className,
      )}
    >
      {children}
    </TooltipContent>
  );
}

/**
 * For a tooltip's trigger inside a sentence: its words can be selected with the rest on a touch
 * screen. Only while it's pressed they can't, so a hold opens the tooltip and selects nothing.
 */
export const TIP_IN_TEXT = "pointer-coarse:select-text pointer-coarse:active:select-none";

/**
 * Gives a card, chip or link its tooltip, on hover, keyboard focus, and press and hold: the item's
 * name, its full path, then its kind and details. Without `read` it shows `path` alone.
 */
export function ItemWithTip({
  path,
  lines,
  read = true,
  className,
  children,
}: {
  path: string;
  lines?: Lines;
  read?: boolean;
  className?: string;
  children: (item: ShownItem) => ReactElement;
}) {
  const actions = use(ItemLinks);
  if (!actions) return null;
  return (
    <actions.Item path={path} read={read}>
      {(item) => (
        <Tooltip>
          <TooltipTrigger asChild className={className}>
            {children(item)}
          </TooltipTrigger>
          <TipContent>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium break-words">{item.name}</span>
              <span className="text-muted-foreground break-all">{item.path}</span>
              {/* Keeps its height while the item is read, so the tooltip doesn't move. */}
              <span className="text-muted-foreground min-h-[1lh]">
                <DetailLine parts={[...goneWords(item, lines), ...item.details]} lines={lines} />
              </span>
            </span>
          </TipContent>
        </Tooltip>
      )}
    </actions.Item>
  );
}

const ring = "outline-none focus-visible:ring-ring focus-visible:ring-(length:--focus-ring-width)";

/**
 * A Page or Collection: its icon, its title, and one line with its kind and the lines a reply
 * changed, or else its last change. It has the same height before the item is read. `path` is null
 * while where it is isn't known, and nothing opens then.
 */
export function ItemCard({
  path,
  name = path ?? "",
  hash,
  lines,
}: {
  path: string | null;
  name?: string;
  hash?: string;
  lines?: Lines;
}) {
  const actions = use(ItemLinks);
  if (!actions) return null;
  return (
    <ItemWithTip path={path ?? name} lines={lines} read={path !== null}>
      {(item) => {
        const [kind, ...more] = item.details;
        const parts = [...goneWords(item, lines), ...(kind ? [kind] : []), ...(lines ? [] : more)];
        return (
          <a
            data-item-card=""
            {...(path === null ? { tabIndex: 0 } : openOn(actions, item.path, hash))}
            className={cn(
              "bg-card text-card-foreground hover:bg-accent rounded-card my-1 flex w-full max-w-[456px] min-w-0 items-center gap-3 border px-3 py-2 no-underline",
              ring,
            )}
          >
            {item.icon}
            <span className="flex min-w-0 flex-col">
              <span className={cn("text-ui-base truncate font-medium", item.gone && "opacity-70")}>
                {item.name}
              </span>
              <span className="text-ui-sm text-muted-foreground min-h-[1lh] truncate">
                <DetailLine parts={parts} lines={lines} />
              </span>
            </span>
          </a>
        );
      }}
    </ItemWithTip>
  );
}

/** A changed file: its icon, its name and the lines changed. One outside the Nest opens nothing. */
export function ItemChip({
  path,
  name,
  lines,
}: {
  path: string | null;
  name: string;
  lines: Lines;
}) {
  const actions = use(ItemLinks);
  if (!actions) return null;
  const look = cn(
    "bg-card text-card-foreground text-ui-sm rounded-control flex min-h-(--chat-row-height) max-w-full min-w-0 items-center gap-1.5 border px-2 no-underline max-sm:min-h-(--control-height)",
    ring,
  );
  return (
    // The tooltip listens for hover on its first element only, so a new element needs a new one.
    <ItemWithTip
      key={path === null ? "text" : "link"}
      path={path ?? name}
      lines={lines}
      read={path !== null}
    >
      {(item) => {
        const inside = (
          <>
            {item.icon}
            <span className="min-w-0 truncate">{item.name}</span>
            <span className="text-muted-foreground shrink-0">
              <LineCounts lines={lines} />
            </span>
          </>
        );
        return path === null ? (
          <span role="group" tabIndex={0} className={look}>
            {inside}
          </span>
        ) : (
          <a {...openOn(actions, item.path)} className={cn(look, "hover:bg-accent")}>
            {inside}
          </a>
        );
      }}
    </ItemWithTip>
  );
}
