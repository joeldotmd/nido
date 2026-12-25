import type { CreateItemExisting } from "@nido/core/content-contract";
import { ApiError } from "@/api/api-client";
import { baseName } from "@/lib/nest-path";

// Why "New" didn't make its item, for the Explorer's name field or a toast: short sentences with
// no "Unable to create" (`writing-style.md`, "Error Messages"). Names are in backticks for
// `InlineCodeText`.

const code = (path: string) => `\`${path}\``;

/**
 * Core's reason as a sentence of its own: without Core's "Unable to create …:" start, with a
 * capital and a full stop.
 */
function reasonSentence(message: string): string {
  const reason = message.replace(/^Unable to [^`:]*(?:`[^`]*`[^`:]*)*: /u, "").replace(/\.$/, "");
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
}

/**
 * Core's reasons that read better in other words: a full disk or quota, which it names by the file
 * system's code, and a missing permission, which it words for logs.
 */
function reasonInApp(reason: string): string {
  if (/`(?:ENOSPC|EDQUOT)`\.?$/u.test(reason)) return "The disk is full.";
  if (/you don't have the necessary permissions\.?$/u.test(reason))
    return "You don't have permission.";
  return reasonSentence(reason);
}

/** What has the name, in words; Core says it with a create's `name-taken`. */
const EXISTING_WORDS: Record<CreateItemExisting, string> = {
  file: "A file",
  folder: "A folder",
  page: "A Page",
  project: "A Project",
};

function isExisting(value: unknown): value is CreateItemExisting {
  return typeof value === "string" && Object.hasOwn(EXISTING_WORDS, value);
}

/** A name typed with a `/` before its end, which would put the item in another folder. */
export const NEW_NAME_HAS_SLASH = "A name can't contain `/`.";

/**
 * A name ending in `/` makes a folder, whatever kind was `chosen` from "New". Null for a blank
 * name, which makes nothing, and an error for a `/` anywhere else.
 */
export function newItemFromName(
  typed: string,
  chosen: "folder" | "file" = "file",
): { kind: "folder" | "file"; name: string } | { error: string } | null {
  const folder = typed.endsWith("/");
  const name = folder ? typed.slice(0, -1) : typed;
  if (name.trim() === "") return null;
  if (name.includes("/")) return { error: NEW_NAME_HAS_SLASH };
  return { kind: folder ? "folder" : chosen, name };
}

/** A folder named in a sentence: its own name as code, or `nestName`, plain, for the Nest's top. */
function folderWords(folder: string, nestName: string): string {
  return folder === "." ? nestName : code(baseName(folder));
}

/**
 * One sentence for why `name` couldn't be made in `folder`. Null for a lost connection, which the
 * page's `ConnectionNotice` reports.
 */
export function createError(
  error: unknown,
  { folder, name, nestName }: { folder: string; name: string; nestName: string },
): string | null {
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") return null;
    switch (error.code) {
      case "name-taken": {
        const existing = error.details?.existing;
        const what = isExisting(existing) ? EXISTING_WORDS[existing] : "An item";
        return `${what} with this name already exists in ${folderWords(folder, nestName)}.`;
      }
      case "protected": {
        // Core checks the folder before the new item's own path, so a refused path that is the
        // folder means nothing can be made there.
        const [, protectedName, refused] =
          /^Unable to write in `([^`]+)`: `(.*)`$/u.exec(error.message) ?? [];
        if (protectedName !== undefined && refused === folder) {
          return `You can't create items inside ${code(protectedName)}.`;
        }
        return `${code(name)} is a reserved name.`;
      }
      case "invalid-name":
        return "Enter a valid name.";
      default:
        break;
    }
  }
  return reasonInApp(error instanceof Error ? error.message : String(error));
}
