import { ApiError, INVALID_REQUEST } from "@/api/api-client";
import { baseName, parentPath } from "@/lib/nest-path";
import type {
  UploadClash,
  UploadedItem,
  UploadFailedItem,
  UploadItem,
  UploadRefusal,
} from "@nido/core/content-contract";
import { folderText } from "../name-taken-text";
import { reasonSentence } from "../reason-sentence";
import { trashRefusalText } from "../trash/trash-sentences";

// Upload's sentences, in the clash dialog and the toasts. Names are in curly quotes.

/** A name in quotes. */
const quoted = (name: string) => `“${name}”`;

/** How many names a list shows before "and N more". */
const LISTED_NAMES = 3;

/** Why the items called `names` didn't land. `kinds` says which are files. */
function failureText(
  { reason, code, name }: UploadFailedItem,
  names: readonly string[],
  kinds: UploadKinds,
): string {
  const list = nameList(names);
  const one = names.length === 1;
  switch (reason) {
    case "disk-full":
      return code === "EDQUOT"
        ? `${list} couldn't be uploaded because you've reached your storage limit.`
        : `The disk is full. ${list} couldn’t be uploaded.`;
    case "not-allowed":
      if (code === "EROFS") return "The file system is read-only.";
      if (code === "EACCES") return `You don't have permission to upload ${list} here.`;
      return `The system wouldn’t let you save ${list} here.`;
    case "name-too-long":
      return one
        ? `The name ${list} is too long. Shorten it and try again.`
        : `The names ${list} are too long. Shorten them and try again.`;
    case "in-use":
      return `${list} ${one ? "is" : "are"} in use.`;
    case "folder-in-place":
      return kinds.get(name) === "file"
        ? `A folder named ${quoted(name)} already exists here.`
        : `A folder already has the same name as a file in ${list}.`;
    case "other":
      if (code === undefined) return `${list} couldn't be uploaded.`;
      return code === "EIO"
        ? `The drive reported an error while uploading ${list}.`
        : `${list} couldn’t be uploaded (${code}).`;
  }
}

/**
 * Look up each item by name to distinguish a file blocked by a folder from a file skipped during a
 * folder merge.
 */
export type UploadKinds = ReadonlyMap<string, UploadItem["kind"]>;

/** "“a”", "“a” and “b”", "“a”, “b”, and “c”", "“a”, “b”, “c”, and 2 more". */
export function nameList(names: readonly string[]): string {
  const shown = names.slice(0, names.length > LISTED_NAMES + 1 ? LISTED_NAMES : names.length);
  const rest = names.length - shown.length;
  const parts = shown.map(quoted);
  const last = rest > 0 ? `${rest} more` : parts.pop();
  if (parts.length === 0) return last ?? "";
  return `${parts.join(", ")}${parts.length > 1 ? "," : ""} and ${last}`;
}

const items = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;

const what = (names: readonly string[]) => {
  const [only] = names;
  return names.length === 1 && only !== undefined ? quoted(only) : items(names.length);
};

/** "Uploading “report.pdf” to “Docs”…", or "Uploading 5 items to “Docs”…". */
export const uploading = (names: readonly string[], folderName: string) =>
  `Uploading ${what(names)} to ${quoted(folderName)}…`;

/** "Uploaded “report.pdf” to “Docs”", or "Uploaded 5 items to “Docs”". */
export const uploaded = (names: readonly string[], folderName: string) =>
  `Uploaded ${what(names)} to ${quoted(folderName)}`;

/**
 * Undo restores the originals and moves everything added by the upload to trash. Mention both
 * effects unless the upload simply replaced one item. A merged folder can contain several
 * replacements.
 */
export function uploadedReplacing(
  landed: readonly UploadedItem[],
  replaced: readonly string[],
  folderName: string,
): { text: string; undoneText: string } {
  const names = landed.map((item) => item.name);
  const allReplaced = landed.every((item) => item.outcome === "replaced");
  const count = replaced.length;
  let text = `${uploaded(names, folderName)}, replacing ${count} existing ${count === 1 ? "item" : "items"}`;
  if (allReplaced) {
    text = `Replaced ${what(names)} in ${quoted(folderName)}`;
  } else if (landed.length === 1 && landed[0]?.outcome === "merged") {
    text = `Merged ${what(names)} in ${quoted(folderName)}, replacing ${items(count)}`;
  }

  const [only] = replaced;
  const back =
    count === 1 && only !== undefined ? `\`${only}\`` : `${items(count)} in ${quoted(folderName)}`;
  const undoneText = `Restored ${back}`;
  return {
    text,
    undoneText:
      allReplaced && landed.length === 1
        ? undoneText
        : `${undoneText}. Everything from this upload is in the trash.`,
  };
}

/**
 * An upload that stopped partway: "3 of 5 items uploaded.", then a sentence for each reason, in
 * the order they first appear. A name in `sent` that's in neither `landed` nor `failed` never got
 * read. Messages that name paths go through `failureMessages` for inline formatting.
 */
export function incomplete(
  sent: readonly string[],
  landed: readonly string[],
  failed: readonly UploadFailedItem[],
  kinds: UploadKinds,
): string {
  const groups = new Map<string, { item: UploadFailedItem; names: string[] }>();
  for (const item of failed) {
    if (item.message !== undefined || skippedPath(item)) continue;
    const own = item.reason === "folder-in-place";
    const key = [item.reason, item.code, own ? item.name : ""].join("\n");
    const group = groups.get(key) ?? { item, names: [] };
    // Merge reports each file it left out, all under the folder's name: name the folder once.
    if (!group.names.includes(item.name)) group.names.push(item.name);
    groups.set(key, group);
  }
  const reached = new Set([...landed, ...failed.map((item) => item.name)]);
  const missed = sent.filter((name) => !reached.has(name));
  const partial = [...new Set(failed.filter((item) => item.partial).map((item) => item.name))];
  return [
    sent.length === 1 && landed.length === 0
      ? "The upload didn't finish."
      : `${landed.length} of ${items(sent.length)} uploaded.`,
    ...[...groups.values()].map(({ item, names }) => failureText(item, names, kinds)),
    ...(missed.length > 0 ? [`The upload stopped before it reached ${nameList(missed)}.`] : []),
    ...(partial.length > 0
      ? [`Some files in ${nameList(partial)} may already have uploaded.`]
      : []),
  ].join(" ");
}

/** A merge reports the top folder as the item and the skipped file by its destination. */
function skippedPath(item: UploadFailedItem) {
  return item.reason === "folder-in-place" ? item.path : undefined;
}

/** Limit the list of skipped files without hiding other errors in the same upload. */
export function failureMessages(failed: readonly UploadFailedItem[], nestName: string): string[] {
  const messages = new Set<string>();
  const skipped = new Set<string>();
  for (const item of failed) {
    if (item.message !== undefined) {
      const { trash } = item;
      messages.add(
        (trash && trashRefusalText(trash.code, trash.refusal, { nestName, replacing: true })) ??
          item.message,
      );
      continue;
    }
    const path = skippedPath(item);
    if (!path || skipped.has(path)) continue;
    skipped.add(path);
    if (skipped.size > LISTED_NAMES) continue;
    const name = baseName(path);
    messages.add(
      `A folder named ${quoted(name)} already exists in ${folderText(parentPath(path), nestName)}.`,
    );
  }
  const more = skipped.size - LISTED_NAMES;
  if (more > 0)
    messages.add(
      more === 1 ? "1 more file wasn't uploaded." : `${more} more files weren't uploaded.`,
    );
  return [...messages];
}

/**
 * For HTTP 413, keep the server’s message unless it’s missing or says “Invalid request.” In those
 * cases, name the file only for a single-file upload. A batch can exceed the limit even when each
 * file fits.
 */
export function uploadError(error: unknown, file: string | null): string {
  if (
    error instanceof ApiError &&
    error.status === 413 &&
    (!error.details?.message || error.details.message === INVALID_REQUEST)
  ) {
    return file === null ? "This upload is too large." : `${quoted(file)} is too large to upload.`;
  }
  if (error instanceof ApiError) {
    if (error.kind === "unreachable") {
      return error.status === 401
        ? "You’re signed out. Sign back in."
        : "Unable to connect to the server.";
    }
    if (error.code === "item-gone") return "The upload folder couldn't be found.";
    const refusal = error.details?.uploadRefusal;
    if (refusal) return refusalText(refusal);
    if (!error.details?.message || error.details.message === INVALID_REQUEST) {
      return error.kind === "server"
        ? "The upload couldn't be completed."
        : "The server rejected the upload.";
    }
  }
  return reasonSentence(error instanceof Error ? error.message : String(error));
}

function refusalText({ reason, path }: UploadRefusal): string {
  switch (reason) {
    case "protected":
      return `You can't upload files to ${quoted(path)}.`;
    case "no-free-name":
      return `No name is available for another copy of ${quoted(path)}.`;
    case "invalid-path":
      return `\`${path}\` isn't a valid upload path.`;
  }
}

/** Whether Merge fits `clash`: a folder uploaded where a folder has its name. */
export const canMerge = (clash: UploadClash, kind: UploadItem["kind"]) =>
  kind === "folder" && clash.existing === "folder";

/**
 * The clash dialog's words for `clash`: a short title, and one line naming what's there. `folder`
 * is the one it uploads into, as `folderText` writes it.
 */
export function clashWords(clash: UploadClash, kind: UploadItem["kind"], folder: string) {
  return {
    title: clash.existing === "folder" ? "Folder already exists" : "File already exists",
    line: `A ${clash.existing} named ${quoted(clash.name)} already exists in ${folder}. Replace moves the existing item to trash.`,
    merge: canMerge(clash, kind),
  };
}

/** The clash dialog's box, shown while `others` more taken names wait: this one and them. */
export const forOthersLabel = (others: number) => `Apply to all ${others + 1} when possible`;
