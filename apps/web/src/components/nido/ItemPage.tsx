import type { ItemSummary, ItemMode } from "@nido/core/content-contract";
import { useLocation, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Breadcrumb } from "./Breadcrumbs";
import { itemCrumbs } from "./item-crumbs";
import type { ItemAddress, KnownItem } from "./known-item";
import { ancestorPaths, contentKind, itemTitle } from "./item-labels";
import { EditorActions } from "./EditorActions";
import { PageLoadingContext, useHeldPlaceholder } from "./page-loading";
import { useItemPublicLink } from "./open-item";
import { useKnownItem } from "./use-known-item";
import { folderLayoutKey, useContentsLayout } from "./use-contents-layout";
import { usePlaceholderTiming } from "./use-placeholder-timing";
import { trashedTabKey, useWorkspace } from "./workspace-context";
import { WorkspacePage } from "./WorkspacePage";
import { WorkspaceEditor } from "./WorkspaceEditor";
import { KeptPageContext } from "./page/kept-page";
import { usePageSaveStatus } from "./page/use-page-saving";
import { TrashedActions } from "./trash/TrashedActions";
import { TrashedPlaceContext, type TrashedPlace } from "./trash/trashed-place";

/** A trashed item's page: where it was, its tab, and the red bar over its contents. */
export type TrashedPage = {
  place: TrashedPlace;
  /**
   * `entry`: the tab is on the trash entry, at the entry's address. `item`: the tab is the one open
   * on the item, at the item's own address.
   */
  tab: "entry" | "item";
  bar: ReactNode;
};

/** An item's first mode, which its address leaves out. */
const defaultMode = (item: ItemSummary): ItemMode => item.modes[0] ?? "preview";

/** The mode shown of `modes`: `requested` when it's one of them, else the first. */
const modeOf = (modes: readonly ItemMode[], requested: ItemMode | undefined): ItemMode =>
  requested && modes.includes(requested) ? requested : (modes[0] ?? "preview");

/** The mode `item` shows in: `requested` when the item offers it, else its first mode. */
export const shownMode = (item: ItemSummary, requested: ItemMode | undefined): ItemMode =>
  modeOf(item.modes, requested);

const KIND_NAMES: Record<string, string> = { d: "folder", p: "page", f: "file" };

/** Announce the title when known. Otherwise use the item kind from the address. */
function loadingStatus(title: string | null, kind: string | undefined): string {
  if (title !== null) return `Loading “${title}”`;
  const kindName = kind === undefined ? undefined : KIND_NAMES[kind];
  return kindName ? `Loading ${kindName}` : "Loading";
}

/** The crumbs of an item still loading: the Nest's, then what's known of the folders and title. */
function loadingCrumbs(nestName: string, known: KnownItem): Breadcrumb[] {
  if (known.path === ".") return [{ label: nestName }];
  if (known.path !== null && known.title !== null) {
    return itemCrumbs(nestName, known.path, known.title);
  }
  // Without the path, the folders between are unknown: they show when the item does.
  return [
    { label: nestName, path: "." },
    known.title === null ? { length: known.nameLength } : { label: known.title },
  ];
}

/**
 * An item in its mode, under its breadcrumbs. Showing it adds or updates its tab and opens its
 * folders in the sidebar. `mode` is the address's, used when the item offers it; `onModeChange`
 * gets undefined for the default mode.
 *
 * While `item` is null the page loads in the shape of the mode it will most likely show in
 * (`useKnownItem`). `pending` is the item's summary when the route has it but isn't ready to show
 * it: it shapes the page, but the tab and folders wait for `item`. `loadingFolderKey` lets Contents
 * load in the folder's own layout. Placeholders show after a moment and then stay a moment at
 * least, and parts that arrive meanwhile swap together (`usePlaceholderTiming`). One status tells
 * screen readers the page is loading; placeholders are hidden from them.
 *
 * `trashed`: the item is read from the trash and shows read-only, in its first mode, with only the
 * actions that read it, and its folders aren't opened in the sidebar. `deleted`: a Page whose file
 * was deleted outside Nido while it was open shows as the editor last had it, read-only, with no
 * actions.
 */
export function ItemPage({
  item,
  address,
  pending = null,
  mode: requested,
  loadingFolderKey = null,
  onModeChange,
  trashed = null,
  deleted = null,
}: {
  item: ItemSummary | null;
  address: ItemAddress;
  pending?: ItemSummary | null;
  mode: ItemMode | undefined;
  loadingFolderKey?: string | null;
  onModeChange(mode: ItemMode | undefined): void;
  trashed?: TrashedPage | null;
  deleted?: { bar: ReactNode } | null;
}) {
  const { nest, showTab, revealFolders, showDetails } = useWorkspace();
  const publicLink = useItemPublicLink();
  const { href } = useLocation();
  // While the next address loads, this page still shows; its tab mustn't take that address.
  const settled = useRouterState({
    select: (state) => state.resolvedLocation?.href === state.location.href,
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const known = useKnownItem(address, pending);
  // The parts still loading: the modes count themselves (`usePlaceholders`).
  const [loadingParts, setLoadingParts] = useState(0);
  const addLoading = useCallback(() => {
    setLoadingParts((count) => count + 1);
    return () => setLoadingParts((count) => count - 1);
  }, []);
  const loading = item === null || loadingParts > 0;
  const { shown, holding } = usePlaceholderTiming(loading);
  const pageLoading = useMemo(() => ({ shown, holding, addLoading }), [shown, holding, addLoading]);
  // While placeholders are held, an item that was still loading is drawn as loading, so all parts
  // swap at once.
  const ready = useHeldPlaceholder(item === null, { shown, holding }) ? null : item;
  const path = item?.path ?? null;
  const label = item && (item.path === "." ? nest.displayName : itemTitle(item));
  const kind = item && contentKind(item);
  const collectionLayout = item?.collectionLayout;
  // A tab on a trash entry is the entry's, so two items trashed from one place never share one.
  const onEntry = trashed?.tab === "entry" ? trashed.place.entryId : null;
  const key = item && (onEntry !== null ? trashedTabKey(onEntry) : (item.id ?? item.path));
  const inTrash = trashed !== null;
  // In the trash, or gone: shown as it was, read-only.
  const away = inTrash || deleted !== null;
  // New items go in an item that can hold others, never in one in the trash or gone.
  const canContain = !away && item?.canContain === true;

  useEffect(() => {
    if (settled && key !== null && label !== null && kind !== null && path !== null) {
      showTab({
        key,
        label,
        kind,
        layout: collectionLayout,
        path: onEntry !== null ? null : path,
        canContain,
      });
    }
    // The tab keeps the address it was last at, mode included.
  }, [showTab, settled, key, label, kind, collectionLayout, path, href, onEntry, canContain]);

  useEffect(() => {
    if (path !== null && !away) revealFolders(ancestorPaths(path));
  }, [revealFolders, path, away]);

  const top = (ready?.path ?? known.path) === ".";
  const title = top ? nest.displayName : (ready?.name ?? known.name);
  // What its tab and last crumb show: its title, else its name.
  const shownTitle = top ? nest.displayName : ready ? itemTitle(ready) : known.title;
  const knownModes = known.modes?.modes;
  // A trashed or deleted item shows in its first mode only, and a Collection, whose items aren't
  // read there, as the page it is.
  const asked = away ? (item?.modes[0] === "collection" ? "page" : undefined) : requested;
  const mode = ready
    ? shownMode(ready, asked)
    : knownModes
      ? modeOf(knownModes, asked)
      : (asked ?? "preview");
  // The mode's own content loads as soon as the item is in, unless it's for another mode.
  const modeItem = item && shownMode(item, asked) === mode ? item : null;
  // Use the address's folder key during loading so the layout doesn't jump.
  const [layout, setLayout] = useContentsLayout(
    mode !== "contents" ? null : ready ? folderLayoutKey(ready, nest.id) : loadingFolderKey,
  );
  const changeMode = (next: ItemMode) =>
    onModeChange(ready && next === defaultMode(ready) ? undefined : next);
  // The status of a Page's saves, once its Page view has opened it for typing.
  const saveStatus = usePageSaveStatus(
    ready === null || away ? null : { nestId: nest.id, id: ready.id, path: ready.path },
  );
  const crumbs = ready
    ? itemCrumbs(nest.displayName, ready.path, itemTitle(ready))
    : loadingCrumbs(nest.displayName, known);

  return (
    <TrashedPlaceContext value={trashed?.place ?? null}>
      <PageLoadingContext value={pageLoading}>
        <WorkspacePage
          crumbs={crumbs}
          // A trashed or deleted item can't be renamed from its crumb.
          item={away ? null : ready}
          scrollRef={scrollRef}
          tabKey={key}
          busy={loading}
          notice={trashed?.bar ?? deleted?.bar}
          actions={
            deleted ? null : inTrash ? (
              <TrashedActions
                item={ready}
                onShowDetails={() => {
                  if (ready) showDetails(ready);
                }}
              />
            ) : (
              <EditorActions
                mode={mode}
                availableModes={ready?.modes ?? knownModes ?? [mode]}
                onModeChange={changeMode}
                onShowDetails={() => {
                  if (ready) showDetails(ready);
                }}
                item={ready}
                layout={mode === "contents" ? { value: layout, onChange: setLayout } : undefined}
                link={ready ? () => publicLink(ready) : undefined}
                pending={ready === null}
                saveStatus={saveStatus}
              />
            )
          }
        >
          <p
            role="status"
            className="sr-only"
            // Keep the outline visible during the 200ms wait for the page placeholders.
            data-placeholders-wait={(loading && !shown) || undefined}
          >
            {shown && loading ? loadingStatus(shownTitle, address.kind) : null}
          </p>
          <KeptPageContext value={deleted !== null}>
            <WorkspaceEditor
              item={modeItem}
              title={title}
              titleLength={known.nameLength}
              top={top}
              known={known}
              layout={layout}
              mode={mode}
              scrollRef={scrollRef}
              onModeChange={changeMode}
              onShowDetails={showDetails}
            />
          </KeptPageContext>
        </WorkspacePage>
      </PageLoadingContext>
    </TrashedPlaceContext>
  );
}
