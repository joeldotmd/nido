import type { ItemSummary } from "@nido/core/content-contract";
import {
  createContext,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { ItemIcon } from "../ItemIcon";
import { useMoveActions } from "../move/move-actions";
import { useCloseSidebarOverlay } from "../sidebar-overlay";
import { useTrashedPlace } from "../trash/trashed-place";
import { holdsItems } from "../upload/picked-files";
import { NewItemNamingContext } from "./new-item-field";
import { NewItemDialog, type NewItemNaming } from "./NewItemDialog";
import { useNewPage } from "./use-new-page";
import { NEW_PROJECT_LABEL, useNewProject } from "./use-new-project";

/**
 * The New group: the rows that make an item, in their order, wherever they show. Each names the
 * kind it makes and the icon the Explorer gives that kind.
 */
export const NEW_ITEM_ROWS = {
  "new-page": { label: "New page", kind: "page", icon: "page" },
  "new-folder": { label: "New folder", kind: "folder", icon: "container" },
  "new-file": { label: "New file", kind: "file", icon: "file" },
  "new-project": { label: NEW_PROJECT_LABEL, kind: "project", icon: "project" },
} as const satisfies Record<
  string,
  {
    label: string;
    kind: "page" | "project" | NewItemNaming["kind"];
    icon: "page" | "container" | "file" | "project";
  }
>;

export type NewItemRowId = keyof typeof NEW_ITEM_ROWS;

/** The rows a menu shows, and what picking each does; those left out don't apply there. */
export type NewItemActions = Partial<Record<NewItemRowId, () => void>>;

/**
 * `actions` as menu rows, in `NEW_ITEM_ROWS`' order, each with its kind's icon. `Item` is the
 * menu's own row, from shadcn's DropdownMenu or ContextMenu.
 */
export function NewItemRows({
  Item,
  actions,
}: {
  Item: ComponentType<{ onSelect?(event: Event): void; children: ReactNode }>;
  actions: NewItemActions;
}) {
  return (Object.keys(NEW_ITEM_ROWS) as NewItemRowId[]).flatMap((id) => {
    const onSelect = actions[id];
    if (!onSelect) return [];
    return [<NewItemRow key={id} id={id} Item={Item} onSelect={onSelect} />];
  });
}

/** The New group's row `id`: its kind's icon and its label, as `Item`, the menu's own row. */
export function NewItemRow({
  id,
  Item,
  onSelect,
}: {
  id: NewItemRowId;
  Item: ComponentType<{ onSelect?(event: Event): void; children: ReactNode }>;
  onSelect?(): void;
}) {
  const { label, icon } = NEW_ITEM_ROWS[id];
  return (
    <Item onSelect={onSelect}>
      <ItemIcon kind={icon} />
      {label}
    </Item>
  );
}

/**
 * What the New group's rows do, for every place that shows them. `returnFocus` gives what focus
 * goes back to when the dialog closes; `onOpened` runs once the item made has opened.
 */
type NewItemStarts = {
  newPage(folder: string, onOpened: () => void, onFailed?: () => void): void;
  name(naming: NewItemNaming, returnFocus: () => HTMLElement | null, onOpened: () => void): void;
  newProject(folder: string, returnFocus: () => HTMLElement | null, onOpened: () => void): void;
};

const NewItemStartsContext = createContext<NewItemStarts | null>(null);

/**
 * Gives the items under it the New group's rows (`useNewItemActions`), with the one dialog that
 * asks a new folder's or file's name and the one New project dialog. It sits inside the workspace
 * shell, so a row's menu that closes keeps the dialog it opened.
 */
export function NewItemProvider({ children }: { children: ReactNode }) {
  const { newPage } = useNewPage();
  const project = useNewProject(null);
  const [asked, setAsked] = useState<{
    naming: NewItemNaming;
    returnFocus: HTMLElement | null;
    onOpened(): void;
    // Counts the dialog's openings, so each starts with an empty name.
    opening: number;
  } | null>(null);
  const [open, setOpen] = useState(false);
  // The same value from one render to the next, so the rows that read it don't draw again.
  const latestNewPage = useRef(newPage);
  latestNewPage.current = newPage;
  const latestNewProject = useRef(project.start);
  latestNewProject.current = project.start;
  const starts = useMemo<NewItemStarts>(
    () => ({
      newPage: (folder, onOpened, onFailed) => latestNewPage.current(folder, onOpened, onFailed),
      name: (naming, returnFocus, onOpened) => {
        setAsked((last) => ({
          naming,
          returnFocus: returnFocus(),
          onOpened,
          opening: (last?.opening ?? 0) + 1,
        }));
        setOpen(true);
      },
      newProject: (folder, returnFocus, onOpened) =>
        latestNewProject.current(folder, { returnFocus: returnFocus(), onOpened }),
    }),
    [],
  );
  return (
    <NewItemStartsContext value={starts}>
      {children}
      {asked === null ? null : (
        <NewItemDialog
          key={asked.opening}
          naming={asked.naming}
          open={open}
          onOpenChange={setOpen}
          returnFocus={asked.returnFocus}
          onOpened={asked.onOpened}
          onClosed={() => setAsked(null)}
        />
      )}
      {project.dialog}
    </NewItemStartsContext>
  );
}

/**
 * The New group's rows for `folder`: New page makes an "Untitled" Page in it at once and opens it
 * (`useNewPage`). New folder and New file start the Explorer's name row inside `folder` when chosen
 * in the Explorer, and open the dialog anywhere else, which asks for the name and makes the item in
 * it; focus goes back to what `returnFocus` gives when the field or the dialog closes. New project
 * opens the New project dialog with Location at `folder`, wherever it's chosen. `onNaming` runs
 * first, so the menu they were chosen in can leave focus in the field or the dialog; New page runs
 * it too where the new Page's name opens as a field. If that Page can't be made, focus goes back
 * as if no field had opened: `onNaming(false)` lets a menu still closing give it back, and once
 * the menu has gone it goes to what `returnFocus` gives, unless something else has taken it. None
 * where `folder` can't hold items or is trashed, or outside `NewItemProvider`.
 */
export function useNewItemActions(
  folder: ItemSummary | null | undefined,
  {
    returnFocus,
    onNaming,
  }: { returnFocus(): HTMLElement | null; onNaming?(naming?: boolean): void },
): NewItemActions {
  const starts = useContext(NewItemStartsContext);
  const nameInExplorer = useContext(NewItemNamingContext);
  const trashed = useTrashedPlace();
  // Started in the sidebar over a phone's page, the item made shows once the sidebar closes.
  const closeOverlay = useCloseSidebarOverlay();
  const moves = useMoveActions();
  if (!starts || !folder || trashed || !holdsItems(folder)) return {};
  const name = (kind: NewItemNaming["kind"]) => {
    onNaming?.();
    if (nameInExplorer) nameInExplorer(kind, folder.path, returnFocus());
    else starts.name({ kind, folder: folder.path }, returnFocus, closeOverlay);
  };
  return {
    "new-page": () => {
      if (!moves?.renameWhenShown) return starts.newPage(folder.path, closeOverlay);
      onNaming?.();
      const back = returnFocus();
      starts.newPage(folder.path, closeOverlay, () => {
        onNaming?.(false);
        const now = document.activeElement;
        if (now === null || now === document.body) back?.focus();
      });
    },
    "new-folder": () => name(NEW_ITEM_ROWS["new-folder"].kind),
    "new-file": () => name(NEW_ITEM_ROWS["new-file"].kind),
    "new-project": () => {
      onNaming?.();
      starts.newProject(folder.path, returnFocus, closeOverlay);
    },
  };
}
