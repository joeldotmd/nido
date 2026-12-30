import { ListHeader } from "@nido/ui";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useCreateItem } from "@/api/create-queries";
import { baseName } from "@/lib/nest-path";
import { readingOf } from "@/api/readings";
import { pathLink } from "@/routes/item-address";
import { ItemIcon } from "../ItemIcon";
import { RenameField } from "../move/RenameField";
import { useOpenInWorkspace } from "../open-item";
import { SidebarEntry } from "../SidebarEntry";
import { useWorkspace } from "../workspace-context";
import { NewItemFieldContext, NewItemNamingContext, type NewItemField } from "./new-item-field";
import { createError, newItemFromName } from "./new-item-sentences";
import { NewItemButton, NewItemFloat, useNewItemFloats, type NewItemChoice } from "./NewItemButton";
import { useNewPage } from "./use-new-page";
import { useNewProject } from "./use-new-project";
import type { SeenPath } from "@/api/readings";

/** The empty name a new item's field starts from. */
const NEW_NAME = { kind: "file", name: "" } as const;

type Kind = "folder" | "file";

/**
 * The Explorer's header over `children`, its list: "Search files" and "New", whose menu offers
 * Page, Collection, Folder, File and Project, all in `folder`, which its tooltip names. On a phone, "New"
 * floats over the bottom right of the list instead. Page and Collection make an
 * "Untitled" one at once and open it with its title ready to type over (`useNewPage`); Project opens the New project dialog
 * with Location at `folder`. Folder and File open a name field like Rename's, first among
 * `folder`'s items in the tree, or over the list while a search shows instead of the tree or the
 * folder isn't in it. New folder and New file
 * in a menu inside the list, a row's or its empty space's, open the same field in that row's
 * folder; closing it gives focus back to that row, or to "New" from the empty space's. Closing the
 * folder closes the field. Enter, or clicking away, makes the item in its folder and opens it: a
 * folder when the name ends in `/`, else the kind chosen. Escape, or an empty name, closes the
 * field. A name Core refuses keeps the field open, with why under it.
 */
export function ExplorerListHeader({
  filter,
  onFilterChange,
  folder,
  children,
}: {
  filter: string;
  onFilterChange(filter: string): void;
  /** The destination path and reading from `newItemFolder` for the item on screen. */
  folder: SeenPath;
  /** The tree, or the search's results while `filter` isn't empty. */
  children: ReactNode;
}) {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);
  const floats = useNewItemFloats();
  // The kind the field makes, and the Nest path of the folder it goes in.
  const [naming, setNaming] = useState<{ kind: Kind; folder: SeenPath } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Each opening of the field, and whether its folder turned out not to be in the tree.
  const [opening, setOpening] = useState(0);
  const [notInTree, setNotInTree] = useState(false);
  const newButton = useRef<HTMLButtonElement | null>(null);
  const { newPage } = useNewPage();
  const { newPage: newCollection } = useNewPage("collection");
  const project = useNewProject(null);
  // Whether Project, Page or Collection was chosen, so the closing menu leaves focus in the dialog or the new
  // page's title.
  const leaveFocus = useRef(false);
  // Whether the field still takes a name. Closing it moves focus away, and the field's blur that
  // follows must not make the item it was closed without. A choice in the menu sets it too, so the
  // closing menu leaves focus in the field.
  const open = useRef(false);
  // Closing the field gives focus back to what started it, or to "New".
  const refocus = useRef(false);
  const focusBack = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (naming !== null || !refocus.current) return;
    refocus.current = false;
    const back = focusBack.current?.isConnected ? focusBack.current : newButton.current;
    back?.focus();
  }, [naming]);

  // Kept from one render to the next, so the rows that read it through context don't draw again.
  const start = useCallback(
    (kind: Kind, into: SeenPath = folder, returnFocus: HTMLElement | null = null) => {
      open.current = true;
      focusBack.current = returnFocus;
      setError(null);
      setNaming({ kind, folder: into });
      setOpening((count) => count + 1);
      setNotInTree(false);
    },
    [folder],
  );
  const close = () => {
    open.current = false;
    refocus.current = true;
    setNaming(null);
    setError(null);
  };
  const onRename = (typed: string) => {
    if (!open.current || naming === null) return;
    const asked = newItemFromName(typed, naming.kind);
    if (asked === null) return close();
    if ("error" in asked) return setError(asked.error);
    const into = naming.folder;
    create.mutate(
      { kind: asked.kind, folder: into, name: asked.name },
      {
        onSuccess: (created) => {
          const { path } = created;
          open.current = false;
          setNaming(null);
          setError(null);
          openInWorkspace({ path }, pathLink(nestParam, path, readingOf(created)));
        },
        onError: (failure) =>
          setError(
            createError(failure, { ...asked, folder: into.path, nestName: nest.displayName }),
          ),
      },
    );
  };

  const kind = naming?.kind;
  const entry = (depth?: number) => (
    <SidebarEntry
      label={kind === "folder" ? "New folder" : "New file"}
      icon={<ItemIcon kind={kind === "folder" ? "container" : "file"} />}
      depth={depth}
      // Tree rows keep the tree's row height.
      rowClassName={depth === undefined ? "max-sm:min-h-(--touch-target-size)" : undefined}
      field={
        <RenameField
          placeholder={kind === "folder" ? "Folder name" : "File name"}
          renaming={{
            item: NEW_NAME,
            error,
            busy: create.isPending,
            onRename,
            onCancel: close,
            onEdit: () => setError(null),
          }}
        />
      }
    />
  );
  // The tree shows the field in `folder`; a search's results have no place for it.
  const inTree = filter.trim() === "" && !notInTree;
  const newItemField: NewItemField | null =
    naming !== null && inTree
      ? {
          folder: naming.folder.path,
          opening,
          entry,
          onFolderClosed: () => {
            if (open.current) close();
          },
          onNotInTree: () => setNotInTree(true),
        }
      : null;

  const atOnce = (make: typeof newPage) => {
    leaveFocus.current = true;
    // A page that can't be made opens no title: focus goes back to "New", from the menu
    // still closing or once it has gone, unless something else has taken it.
    make(folder, undefined, () => {
      leaveFocus.current = false;
      const now = document.activeElement;
      if (now === null || now === document.body) newButton.current?.focus();
    });
  };
  const menu: NewItemChoice[] = [
    { label: "Page", kind: "page", onSelect: () => atOnce(newPage) },
    { label: "Collection", kind: "collection", onSelect: () => atOnce(newCollection) },
    { label: "Folder", kind: "container", onSelect: () => start("folder") },
    { label: "File", kind: "file", onSelect: () => start("file") },
    {
      label: "Project",
      kind: "project",
      onSelect: () => {
        leaveFocus.current = true;
        project.start(folder, { returnFocus: newButton.current });
      },
    },
  ];
  const newProps = {
    label: "New",
    tooltip:
      folder.path === "."
        ? "New page, collection, folder, file, or project"
        : `New page, collection, folder, file, or project in \`${baseName(folder.path)}\``,
    menu,
    buttonRef: (button: HTMLButtonElement | null) => {
      newButton.current = button;
    },
    onMenuCloseAutoFocus: (event: Event) => {
      if (open.current || leaveFocus.current) event.preventDefault();
      leaveFocus.current = false;
    },
  };

  return (
    <>
      <ListHeader filterLabel="Search files" filter={filter} onFilterChange={onFilterChange}>
        {floats ? null : <NewItemButton {...newProps} phone={false} />}
      </ListHeader>
      {naming === null || inTree ? null : <div className="shrink-0 px-1.5 pb-1">{entry()}</div>}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <NewItemNamingContext value={start}>
          <NewItemFieldContext value={newItemField}>{children}</NewItemFieldContext>
        </NewItemNamingContext>
        {floats ? <NewItemFloat {...newProps} /> : null}
      </div>
      {project.dialog}
    </>
  );
}
