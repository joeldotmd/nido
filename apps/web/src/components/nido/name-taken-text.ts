import { baseName, parentPath } from "@/lib/nest-path";

/** Show the folder path as code. At the top of a Nest, use its display name instead of `.`. */
export const folderText = (folder: string, nestName: string) =>
  folder === "." ? nestName : `\`${folder}\``;

/** Move and Restore use the same warning because Replace moves the existing item to trash. */
export const nameTakenQuestion = (path: string, nestName: string) =>
  `An item named “${baseName(path)}” already exists in ${folderText(parentPath(path), nestName)}. Replace moves the existing item to trash.`;

/** The name can be taken again between the first prompt and the next restore attempt. */
export const restoreNameTaken = (path: string, nestName: string) =>
  `“${baseName(path)}” couldn’t be restored because an item with that name already exists in ${folderText(parentPath(path), nestName)}.`;
