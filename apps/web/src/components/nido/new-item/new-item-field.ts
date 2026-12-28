import { createContext, type ReactNode } from "react";
import type { SeenPath } from "@/api/readings";

/**
 * The Explorer's name field for a new item while it's open. The tree draws `entry` first in
 * `folder`, a Nest path, after opening it and the folders above it once for each `opening`. It
 * calls `onFolderClosed` when one of them is closed meanwhile, and `onNotInTree` when the folder
 * never shows in the tree, such as inside a hidden folder: the field then shows above the tree.
 */
export type NewItemField = {
  folder: string;
  /** Counts the field's openings, so choosing New again opens the folders again. */
  opening: number;
  entry(depth: number): ReactNode;
  onFolderClosed(): void;
  onNotInTree(): void;
};

export const NewItemFieldContext = createContext<NewItemField | null>(null);

/**
 * Open the Explorer name field for a new folder or file using the path and reading in `folder`.
 * When the field closes, return focus to `returnFocus` or, by default, to "New".
 */
export type NewItemNamingStart = (
  kind: "folder" | "file",
  folder: SeenPath,
  returnFocus?: HTMLElement | null,
) => void;

export const NewItemNamingContext = createContext<NewItemNamingStart | null>(null);
