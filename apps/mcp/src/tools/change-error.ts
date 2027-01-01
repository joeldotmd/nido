import {
  ContentReadError,
  CreateItemError,
  GitIgnoredError,
  isPermissionError,
  NewTextError,
  ProtectedContentPathError,
} from "@nido/core";
import { NestBusyError } from "../nest-turn.js";
import { NoFolderError, NotAFolderError, OutsideRootsError } from "./change-place.js";
import { unreadableText } from "./file-read.js";
import { PlaceError, toolError } from "./place.js";

type Change = {
  operation: "create" | "edit";
  item: "file" | "folder" | "page";
  /** The path, or a new page's title. */
  name: string;
};

const sentences = (...parts: string[]) => parts.filter((part) => part !== "").join(". ");

/** Returns null when the reading tools' words fit, such as for a file that doesn't exist. */
function changeReason({ operation, item }: Change, error: unknown): string | null {
  const editing = operation === "edit";
  // "Unable to create" already says that nothing was created.
  const unchanged = editing ? "Nothing was changed" : "";
  const tellUser = `Tell the user what to ${editing ? "change" : "create"} so they can do it themselves`;
  const made = editing ? "changed" : "created";

  if (error instanceof OutsideRootsError) {
    if (item === "page")
      return "this folder isn't in any of the user's Nests. Use `list_roots` to see the user's Nests";
    return editing
      ? "this file isn't in any of the user's Nests or repositories. Use `list_roots` to see the folders where this tool can change files"
      : `this path isn't in any of the user's Nests or repositories. Use \`list_roots\` to see the folders where this tool can create ${item}s`;
  }
  if (error instanceof NestBusyError) {
    const running = error.running === "upload" ? "an upload" : "another change";
    return `${running} is still running in this Nest. Nothing was changed. Try again in a moment`;
  }
  if (error instanceof GitIgnoredError) {
    const ignores = editing ? "ignores" : "would ignore";
    if (error.code === "ignored")
      return sentences(
        `Git ${ignores} this ${item}, so a mistake couldn't be undone`,
        unchanged,
        tellUser,
      );
    const tryAgain =
      "Try again.\nIf it fails again, ask the user to check that Git works on the computer with their files";
    return sentences(`Git couldn't check whether it ${ignores} this ${item}`, unchanged, tryAgain);
  }
  if (error instanceof ProtectedContentPathError) {
    if (error.folder === ".nido")
      return `this tool can't ${editing ? "change" : "create"} ${item}s in \`.nido\`. Choose a path outside \`.nido\``;
    return editing
      ? `files in \`.git\` can't be changed with this tool. ${tellUser}`
      : `${item}s can't be created in \`.git\` with this tool. ${tellUser}`;
  }
  if (error instanceof NoFolderError)
    return `the folder \`${error.folder}\` doesn't exist. Create it with \`create_folder\` first`;
  if (error instanceof NotAFolderError)
    return `\`${error.path}\` isn't a folder. Give a path in a folder`;
  if (error instanceof NewTextError)
    return error.code === "has-frontmatter"
      ? "`text` starts with frontmatter. Remove the frontmatter and try again"
      : "`text` contains a page ID. Use `create_page` to create the page, which automatically adds its ID";
  if (error instanceof ContentReadError && error.reason === "it isn't valid UTF-8 text")
    return unreadableText;
  if (error instanceof CreateItemError) return createReason(item, error);
  if (isPermissionError(error))
    return sentences(
      "permission denied",
      unchanged,
      `Tell the user which path couldn't be ${made}`,
    );
  return null;
}

function createReason(item: Change["item"], { code, existing }: CreateItemError): string | null {
  switch (code) {
    case "name-taken":
      if (item === "page") return "another item just took the folder name. Try again";
      if (item === "file" && existing === "file")
        return "this file already exists in that location. Use `edit_file` to change it";
      if (item === "folder" && existing !== "file")
        return "this folder already exists in that location. Use the existing folder, or give a different `path`";
      return `a ${item === "file" ? "folder" : "file"} with this name already exists in that location. Give a different \`path\``;
    case "invalid-name":
      return item === "page"
        ? "this title can't be used as a folder name. Give a different `title`"
        : "this name isn't valid. Give a different name";
    case "not-permitted":
      return "permission denied. Tell the user which path couldn't be created";
    default:
      return null;
  }
}

export function changeError(change: Change, error: unknown): Error {
  const reason = changeReason(change, error);
  const cause = error instanceof CreateItemError && error.cause ? error.cause : error;
  return toolError(
    `${change.operation} \`${change.name}\``,
    reason === null ? cause : new PlaceError(reason),
  );
}
