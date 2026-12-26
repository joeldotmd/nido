import { baseName, parentPath } from "@/lib/nest-path";
import type {
  UploadClash,
  UploadFailedItem,
  UploadFailureReason,
  UploadItem,
} from "@nido/core/content-contract";

// Upload's sentences, in the clash dialog and the toasts. Names are in curly quotes.

/** A name in quotes. */
const quoted = (name: string) => `“${name}”`;

/** How many names a list shows before "and N more". */
const LISTED_NAMES = 3;

const REASONS: Record<UploadFailureReason, string> = {
  "disk-full": "the disk is full",
  "not-allowed": "the system doesn't allow it",
  "name-too-long": "the name is too long",
  "in-use": "something has the file open",
  "folder-in-place": "a folder already has the same name as a file in this upload",
  other: "something went wrong",
};

/** Why `item` didn't land, as the end of a sentence; the system's code for `other`. */
export function failureReason({ reason, code }: UploadFailedItem): string {
  const words = REASONS[reason];
  return reason === "other" && code ? `${words} (${code})` : words;
}

/** An item the upload never got to: it stopped first. */
const STOPPED_FIRST = "the upload stopped first";

/** "“a”", "“a” and “b”", "“a”, “b” and “c”", "“a”, “b”, “c” and 2 more". */
export function nameList(names: readonly string[]): string {
  const shown = names.slice(0, names.length > LISTED_NAMES + 1 ? LISTED_NAMES : names.length);
  const rest = names.length - shown.length;
  const parts = shown.map(quoted);
  const last = rest > 0 ? `${rest} more` : parts.pop();
  return parts.length > 0 ? `${parts.join(", ")} and ${last}` : (last ?? "");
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
 * An upload that stopped partway: "3 of 5 items uploaded.", then a sentence for each reason, in
 * the order they first appear. A name in `sent` that's in neither `landed` nor `failed` never got
 * read. Messages that name paths go through `failureMessages` for inline formatting.
 */
export function incomplete(
  sent: readonly string[],
  landed: readonly string[],
  failed: readonly UploadFailedItem[],
): string {
  const byReason = new Map<string, string[]>();
  const add = (reason: string, name: string) => {
    const names = byReason.get(reason) ?? [];
    // Merge reports each file it left out, all under the folder's name: name the folder once.
    if (!names.includes(name)) names.push(name);
    byReason.set(reason, names);
  };
  for (const item of failed)
    if (item.message === undefined && !skippedPath(item)) add(failureReason(item), item.name);
  const reached = new Set([...landed, ...failed.map((item) => item.name)]);
  for (const name of sent) if (!reached.has(name)) add(STOPPED_FIRST, name);
  const sentences = [...byReason].map(([reason, names]) => `${nameList(names)} didn't: ${reason}.`);
  return [`${landed.length} of ${items(sent.length)} uploaded.`, ...sentences].join(" ");
}

/** A merge reports the top folder as the item and the skipped file by its destination. */
function skippedPath(item: UploadFailedItem) {
  return item.reason === "folder-in-place" ? item.path : undefined;
}

/** Limit the list of skipped files without hiding other errors in the same upload. */
export function failureMessages(failed: readonly UploadFailedItem[]): string[] {
  const messages = new Set<string>();
  const skipped = new Set<string>();
  for (const item of failed) {
    if (item.message !== undefined) {
      messages.add(item.message);
      continue;
    }
    const path = skippedPath(item);
    if (!path || skipped.has(path)) continue;
    skipped.add(path);
    if (skipped.size > LISTED_NAMES) continue;
    const name = baseName(path);
    messages.add(`A folder named \`${name}\` already exists in \`${parentPath(path)}\`.`);
  }
  const more = skipped.size - LISTED_NAMES;
  if (more > 0)
    messages.add(
      more === 1 ? "1 more file wasn't uploaded." : `${more} more files weren't uploaded.`,
    );
  return [...messages];
}

/** Whether Merge fits `clash`: a folder uploaded where a folder has its name. */
export const canMerge = (clash: UploadClash, kind: UploadItem["kind"]) =>
  kind === "folder" && clash.existing === "folder";

/** The clash dialog's words for `clash`: a short title, and one line naming what's there. */
export function clashWords(clash: UploadClash, kind: UploadItem["kind"]) {
  return {
    title: clash.existing === "folder" ? "Folder already exists" : "File already exists",
    line: `${quoted(clash.name)} already exists here.`,
    merge: canMerge(clash, kind),
  };
}

/** The clash dialog's box, shown while `others` more taken names wait: this one and them. */
export const forOthersLabel = (others: number) => `Apply to all ${others + 1}`;
