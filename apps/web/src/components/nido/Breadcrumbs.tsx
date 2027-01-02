import type { ItemSummary } from "@nido/core/content-contract";
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@nido/ui";
import { cn } from "@/lib/utils";
import { foldedCrumbs } from "./breadcrumb-fold";
import { FolderLink, FolderPathMenu } from "./FolderLink";
import { ItemContextMenu } from "./ItemContextMenu";
import { ItemIcon } from "./ItemIcon";
import { OnGlass } from "./OnGlass";
import {
  canRename,
  useFocusAfterRename,
  useMoveActions,
  useRenameGestures,
  useRenaming,
} from "./move/move-actions";
import { RenameField } from "./move/RenameField";
import { itemLink } from "@/routes/item-address";
import { useItemPublicLink, useOpenInPanel, useOpenItem } from "./open-item";
import { TextSkeleton } from "./TextSkeleton";
import { useItemTrashKeys } from "./trash/use-item-trash-keys";
import { useWorkspace } from "./workspace-context";

/**
 * A crumb: its label and, for a folder above the page, the folder's Nest path, which it opens. A
 * crumb whose name is still loading is a placeholder `length` characters long.
 */
export type Breadcrumb = { label: string; path?: string } | { length: number };

/** Where the crumbs fit: never wider than 40 characters, 24 where the bar is under 512px. */
const ROOM = "min-w-0 flex-[0_1_24ch] @min-[512px]/bar:flex-[0_1_40ch]";

/**
 * Above phone widths, let the breadcrumbs use the full first line when the bar wraps.
 */
const OWN_LINE = "sm:flex-[1_1_100%]!";

/** Limit the space reserved for the Page name to a few words, measured in em. */
const FEW_WORDS_EM = 12;

/**
 * Where the shown page is: the Nest, with its icon, then each folder above it, each opening it,
 * then the page. Given the page's `item`, the page's crumb has its right-click menu, with Open in
 * new tab and the item's actions, as in the left panel; where items can be moved, a double-click
 * or the menu's Rename turns the page's name into a field.
 *
 * The crumbs never scroll. When the whole path doesn't fit, the folders that don't, from the
 * Nest's on, fold into a "…" placed first, whose menu lists every folder of the path. The page's
 * name gives way last: when it doesn't fit beside "…" it ends in "…" itself. While the page's name
 * is a Rename field, every folder folds, so the field takes the crumbs' whole room. The bar holding
 * the crumbs is the `bar` container that sets their room.
 *
 * `onNeedChange` gets the width they need: "…", then the page's name, up to a few words. A bar
 * that can't give them that beside its buttons wraps (`useBarWraps`), and gives them a line of
 * their own (`wrapped`), except on a phone.
 */
export function Breadcrumbs({
  items,
  item: page,
  wrapped = false,
  onNeedChange,
}: {
  items: Breadcrumb[];
  item?: ItemSummary | null;
  wrapped?: boolean;
  onNeedChange?(width: number): void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const renaming = useRenaming(page, "breadcrumb") !== null;
  const fits = useFoldedCrumbs(navRef, listRef, items, onNeedChange);
  const folded = renaming ? items.length - 1 : fits;
  const folders = items
    .slice(0, -1)
    .flatMap((crumb) =>
      "path" in crumb && crumb.path !== undefined ? [{ label: crumb.label, path: crumb.path }] : [],
    );
  return (
    <nav
      ref={navRef}
      aria-label="Breadcrumb"
      className={cn("nido-ui-navigation", ROOM, wrapped && OWN_LINE)}
    >
      <ol ref={listRef} className="relative flex min-w-0 items-center gap-(--crumb-gap)">
        <li {...outOfView(folded === 0)} className={cn("flex shrink-0", folded === 0 && OUT)}>
          <PathMenu folders={folders} />
        </li>
        {items.map((crumb, index) => (
          <Crumb
            key={index}
            crumb={crumb}
            isNest={index === 0}
            current={index === items.length - 1}
            separator={index > 0}
            folded={index < folded}
            renaming={renaming && index === items.length - 1}
            page={page}
          />
        ))}
      </ol>
    </nav>
  );
}

/**
 * Where a crumb that's out of view sits: still in the list at its whole width, so the fold can
 * measure it, but invisible and hidden from screen readers and the keyboard. It hangs from the
 * right end, so a long one runs out to the left, where it can't make anything scroll sideways.
 */
const OUT = "invisible absolute top-0 right-0";

function outOfView(out: boolean) {
  return out ? { "aria-hidden": true, inert: true } : {};
}

/**
 * How many crumbs fold into "…", measured again whenever the crumbs or their room change size.
 * The list's first child is "…", then each crumb; every one but the page's keeps its whole width.
 * `onNeedChange` gets the width "…" and the page's name need, the name up to `FEW_WORDS_EM`.
 */
function useFoldedCrumbs(
  navRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLOListElement | null>,
  items: Breadcrumb[],
  onNeedChange?: (width: number) => void,
): number {
  const [folded, setFolded] = useState(0);
  const needChanged = useRef(onNeedChange);
  needChanged.current = onNeedChange;
  // The crumbs' names, so a path of new names is measured again.
  const path = items
    .map((crumb) => ("length" in crumb ? `#${crumb.length}` : crumb.label))
    .join("/");
  useLayoutEffect(() => {
    const nav = navRef.current;
    const list = listRef.current;
    if (!nav || !list) return;
    const [fold, ...crumbs] = [...list.children] as HTMLElement[];
    if (!fold) return;
    const measure = () => {
      const widths = crumbs.map((crumb, index) => {
        const width = crumb.getBoundingClientRect().width;
        if (index < crumbs.length - 1) return width;
        // The page's name may be cut: add back what it hides.
        return [...crumb.children].reduce(
          (whole, part) => whole + part.scrollWidth - part.clientWidth,
          width,
        );
      });
      const style = getComputedStyle(list);
      const gap = Number.parseFloat(style.columnGap) || 0;
      const foldWidth = fold.getBoundingClientRect().width;
      setFolded(foldedCrumbs(widths, foldWidth, gap, nav.clientWidth));
      const name = Math.min(
        widths.at(-1) ?? 0,
        FEW_WORDS_EM * (Number.parseFloat(style.fontSize) || 16),
      );
      needChanged.current?.(Math.ceil(crumbs.length > 1 ? foldWidth + gap + name : name));
    };
    measure();
    // Without ResizeObserver the first measurement stands.
    if (typeof ResizeObserver === "undefined") return;
    // The room follows the bar; the crumbs' widths follow their names and the font once it loads.
    const observer = new ResizeObserver(measure);
    for (const element of [nav, fold, ...crumbs]) observer.observe(element);
    return () => observer.disconnect();
  }, [navRef, listRef, path]);
  return folded;
}

function crumbClasses(current: boolean, isNest = false): string {
  return cn(
    "rounded-navigation px-(--crumb-padding-x) py-(--crumb-padding-y)",
    isNest && "flex items-center gap-(--crumb-gap)",
    current ? "text-foreground" : "text-muted-foreground hover:bg-accent",
  );
}

/** A crumb's text: the Nest's with its icon, or a placeholder while the name loads. */
function CrumbLabel({ crumb, isNest }: { crumb: Breadcrumb; isNest: boolean }) {
  const { nest } = useWorkspace();
  if ("length" in crumb) return <TextSkeleton length={crumb.length} />;
  if (!isNest) return crumb.label;
  return (
    <>
      <ItemIcon kind="container" path="." ownIcon={nest.icon} />
      <span className="min-w-0 truncate">{crumb.label}</span>
    </>
  );
}

/** One crumb, after its "/". Only the page's can be cut: a folder that doesn't fit folds whole. */
function Crumb({
  crumb,
  isNest,
  current,
  separator,
  folded,
  renaming,
  page,
}: {
  crumb: Breadcrumb;
  isNest: boolean;
  current: boolean;
  separator: boolean;
  /** Folded into "…": out of view. */
  folded: boolean;
  /** The page's crumb while its name is a Rename field, which takes the room left. */
  renaming: boolean;
  page?: ItemSummary | null;
}) {
  // The page's crumb is cut when it doesn't fit; the Nest's cuts only its name, inside, so its
  // icon, and any artwork drawn past the icon's box, is never cut off in a crowded bar.
  const className = cn(
    crumbClasses(current, isNest),
    current ? (isNest ? "min-w-0" : "truncate") : "whitespace-nowrap",
  );
  const slash = separator ? (
    <span aria-hidden="true" className="text-muted-foreground/60">
      /
    </span>
  ) : null;
  const liClassName = cn(
    "flex items-center gap-(--crumb-gap)",
    current ? "min-w-0" : "shrink-0",
    renaming && "flex-1",
    folded && OUT,
  );
  if ("length" in crumb) {
    // Its text is hidden from screen readers, so the crumb is too until its name arrives.
    return (
      <li aria-hidden="true" inert={folded || undefined} className={liClassName}>
        {slash}
        <span className={className}>
          <CrumbLabel crumb={crumb} isNest={isNest} />
        </span>
      </li>
    );
  }
  const label = <CrumbLabel crumb={crumb} isNest={isNest} />;
  return (
    <li {...outOfView(folded)} className={liClassName}>
      {slash}
      {crumb.path !== undefined && !current ? (
        <FolderPathMenu path={crumb.path} name={crumb.label}>
          <FolderLink path={crumb.path} className={className}>
            {label}
          </FolderLink>
        </FolderPathMenu>
      ) : current && page ? (
        <CurrentCrumb item={page} className={className}>
          {label}
        </CurrentCrumb>
      ) : (
        <span className={className} aria-current={current ? "page" : undefined}>
          {label}
        </span>
      )}
    </li>
  );
}

/** The "…" crumb: a menu of every folder of the path, the Nest first, each opening that folder. */
function PathMenu({ folders }: { folders: { label: string; path: string }[] }) {
  const { nest } = useWorkspace();
  // A modal menu would leave the page unclickable once a folder opens from it.
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label="Show path"
        className={cn(
          crumbClasses(false),
          "data-popup-open:bg-accent focus-visible:ring-ring outline-none focus-visible:ring-(length:--focus-ring-width)",
        )}
      >
        …
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {folders.map((folder) => (
          <DropdownMenuItem key={folder.path} asChild>
            <FolderLink path={folder.path}>
              <OnGlass>
                <ItemIcon
                  kind="container"
                  path={folder.path}
                  name={folder.label}
                  ownIcon={folder.path === "." ? nest.icon : undefined}
                  size="text"
                />
              </OnGlass>
              {folder.label}
            </FolderLink>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The page's crumb, with its right-click menu, which Rename turns into a field. */
function CurrentCrumb({
  item,
  className,
  children,
}: {
  item: ItemSummary;
  className: string;
  children: ReactNode;
}) {
  const moves = useMoveActions();
  const { nestParam } = useWorkspace();
  const open = useOpenItem();
  const openIn = useOpenInPanel({ id: item.id, path: item.path }, itemLink(nestParam, item), item);
  const publicLink = useItemPublicLink();
  const renaming = useRenaming(item, "breadcrumb");
  const { key: renameKey, pointer } = useRenameGestures(item, "breadcrumb");
  const key = useItemTrashKeys(item, "breadcrumb", renameKey);
  const focusRef = useFocusAfterRename(item.path, "breadcrumb");
  const renamable = moves !== null && canRename(item);
  const crumb = (
    <span
      ref={focusRef}
      // Focus comes back to it once its field closes.
      tabIndex={renamable ? -1 : undefined}
      {...key}
      {...pointer}
      hidden={renaming !== null}
      className={cn(className, "outline-none")}
      aria-current="page"
    >
      {children}
    </span>
  );
  return (
    <>
      <ItemContextMenu
        label={`Actions for ${item.name}`}
        onOpenInNewTab={() => open(item, { newTab: true })}
        onOpenIn={openIn}
        link={() => publicLink(item)}
        item={item}
        place="breadcrumb"
      >
        {crumb}
      </ItemContextMenu>
      {renaming ? (
        // Match the breadcrumb padding to keep the name in place.
        <RenameField
          renaming={renaming}
          className="nido-rename-row rounded-navigation px-(--crumb-padding-x) py-(--crumb-padding-y)"
        />
      ) : null}
    </>
  );
}
