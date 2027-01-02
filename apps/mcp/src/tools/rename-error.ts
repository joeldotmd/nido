import { isMissingPathError, PageRenameError } from "@nido/core";
import { ChangeFailedError } from "../change-work.js";
import { NestBusyError } from "../nest-turn.js";
import { invalidTitle } from "./change-error.js";
import { OutsideRootsError } from "./change-place.js";
import { moveConflicts } from "./move-conflicts.js";
import { PlaceError, toolError } from "./place.js";

const notFound = "the page couldn't be found. Use `list_directory` to list the parent folder";

/** Use the first conflict to explain the failure without exposing raw diagnostics. */
async function blockedReason({ blockedPlan }: PageRenameError): Promise<string | null> {
  if (!blockedPlan) return null;
  const [conflict] = await moveConflicts(blockedPlan.conflicts, blockedPlan, "run");
  if (!conflict) return null;
  const { message } = conflict;
  return message.charAt(0).toLowerCase() + message.slice(1).replace(/\.$/u, "");
}

async function renameReason(error: PageRenameError): Promise<string> {
  switch (error.code) {
    case "not-found":
      return notFound;
    case "not-a-page":
      return "this item isn't a page. Use `preview_move` to rename a file or folder";
    case "no-title":
      return "this page is a single Markdown file. Use `edit_file` to change its title or `preview_move` to rename the file";
    case "empty-title":
      return "the title is empty. Give a `title`";
    case "no-name":
      return invalidTitle;
    case "name-taken":
      return "the folder name and all its numbered versions are taken. Give a different `title`";
    case "reserved-name":
      return `\`${error.folderName}\` is a reserved name on Windows. Give a different \`title\``;
    case "cant-edit":
      return "the page title couldn't be saved. Tell the user which page you couldn't rename";
    case "move-failed": {
      if (error.savedTitle === "new")
        return "the new title was saved, but the folder move stopped before it was complete. Use `list_unfinished_transfers` to find the move";
      const blocked = await blockedReason(error);
      return error.savedTitle === "old"
        ? `${blocked ?? "the folder couldn't be moved"}. The original title was restored. Tell the user which page you couldn't rename`
        : `${blocked ?? "the folder move didn't finish"}. Check the page's title and location before trying again`;
    }
  }
}

/** `path` is the one the agent gave. */
export async function renameError(path: string, error: unknown): Promise<Error> {
  if (error instanceof ChangeFailedError) return error;
  const refuse = (reason: string) => toolError(`rename \`${path}\``, new PlaceError(reason));
  if (error instanceof PageRenameError) return refuse(await renameReason(error));
  if (error instanceof NestBusyError) {
    const running = error.running === "upload" ? "an upload" : "another change";
    return refuse(
      `${running} is still running in this Nest. Nothing was changed. Try again in a moment`,
    );
  }
  if (error instanceof OutsideRootsError)
    return refuse(
      "this page isn't in any of the user's Nests. Use `list_roots` to see the user's Nests",
    );
  if (isMissingPathError(error)) return refuse(notFound);
  return toolError(`rename \`${path}\``, error);
}
