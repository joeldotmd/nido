import {
  ContentReadError,
  CreateItemError,
  fileErrorCode,
  GitIgnoredError,
  isPermissionError,
  NewTextError,
  PageNameError,
  ProtectedContentPathError,
} from "@nido/core";
import { ChangeFailedError } from "../change-work.js";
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

export const invalidTitle =
  "this title can't be used as a folder name. Give a `title` with letters or numbers, without `/` or `\\`, and no longer than 255 bytes";

const sentences = (...parts: string[]) => parts.filter((part) => part !== "").join(". ");

/** The file system's own error, if Core kept it. */
const originalError = (error: unknown): unknown =>
  error instanceof CreateItemError && error.cause ? error.cause : error;

/** Returns null when the reading tools' words fit, such as for a file that doesn't exist. */
function changeReason({ operation, item }: Change, error: unknown): string | null {
  const editing = operation === "edit";
  // "Unable to create" already says that nothing was created.
  const unchanged = editing ? "Nothing was changed" : "";
  const tellUser = `Tell the user what to ${editing ? "change" : "create"} so they can do it themselves`;

  if (error instanceof OutsideRootsError) {
    if (item === "page")
      return "this folder isn't in any of the user's Nests. Use `list_roots` to see the user's Nests";
    return editing
      ? "this file isn't in any of the user's Nests or repositories. Use `list_roots` to see the folders where this tool can change files"
      : `this path isn't in any of the user's Nests or repositories. Use \`list_roots\` to see the folders where this tool can create ${item}s`;
  }
  if (error instanceof NestBusyError) {
    const running = error.running === "upload" ? "an upload" : "another change";
    return sentences(
      `${running} is still running in this Nest`,
      unchanged,
      "Try again in a moment",
    );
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
    const { folder } = error;
    if (editing) return `files in \`${folder}\` can't be changed with this tool. ${tellUser}`;
    const nextStep = folder === ".nido" ? "Choose a path outside `.nido`" : tellUser;
    return `${item}s can't be created in \`${folder}\` with this tool. ${nextStep}`;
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
  if (!editing && fileErrorCode(originalError(error)) === "EBUSY")
    return "another app is using this location. Try again in a moment";
  if (error instanceof CreateItemError) return createReason(item, error);
  if (error instanceof PageNameError && error.code === "no-name") return invalidTitle;
  if (isPermissionError(error))
    return sentences(
      "permission denied",
      unchanged,
      `Tell the user which path you couldn't ${editing ? "change" : "create"}`,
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
        ? invalidTitle
        : "a name can't be blank, contain `\\`, or be longer than 255 bytes. Give a different `path`";
    case "not-permitted":
      return "permission denied. Tell the user which path you couldn't create";
    default:
      return null;
  }
}

export function changeError(change: Change, error: unknown): Error {
  if (error instanceof ChangeFailedError) return error;
  const reason = changeReason(change, error);
  return toolError(
    `${change.operation} \`${change.name}\``,
    reason === null ? originalError(error) : new PlaceError(reason),
  );
}
