import type { QueryKey } from "@tanstack/react-query";
import type {
  NestChangeEvent,
  UploadChoice,
  UploadClash,
  UploadItem,
  UploadResult,
} from "@nido/core/content-contract";
import { apiSend, apiSendForm } from "./api-client";
import { isUploadClashes, isUploadResult } from "./api-guards";
import { nestPath } from "./content-queries";
import { seenField, type SeenPath } from "./readings";
import { isStaleAfter } from "./nest-changes";

/** A file to upload: where it goes, relative to the folder it's uploaded into, and its bytes. */
export type UploadEntry = { path: string; file: File };

/**
 * Which of `items`' names are taken in `folder`, Nest-relative (`.` for the top level), sent with
 * the folder's reading.
 */
export async function findUploadClashes(
  nestId: string,
  folder: SeenPath,
  items: UploadItem[],
): Promise<UploadClash[]> {
  const answer = await apiSend(
    "POST",
    nestPath(nestId, "/uploads/clashes"),
    { folder: folder.path, ...seenField(folder, "folderSeen"), items },
    isUploadClashes,
  );
  return answer.clashes;
}

/** The order matters: the API reads the `plan` first, then a `path` before each `file`. */
export function sendUpload(
  nestId: string,
  folder: SeenPath,
  choices: Record<string, UploadChoice>,
  entries: UploadEntry[],
): Promise<UploadResult> {
  const form = new FormData();
  const plan = { folder: folder.path, ...seenField(folder, "folderSeen"), choices, folders: [] };
  form.append("plan", JSON.stringify(plan));
  for (const { path, file } of entries) {
    form.append("path", path);
    form.append("file", file);
  }
  return apiSendForm(nestPath(nestId, "/uploads"), form, isUploadResult);
}

/**
 * Whether `queryKey`'s answer is stale after an upload into `folder`: its listing, and everything
 * inside a folder it replaced or merged, as the change feed would say.
 */
export function isStaleAfterUpload(
  nestId: string,
  folder: string,
  paths: readonly string[],
  queryKey: QueryKey,
): boolean {
  const events: NestChangeEvent[] = [
    { type: "folder-changed", path: folder },
    ...paths.map((path): NestChangeEvent => ({ type: "deleted", id: null, path })),
  ];
  return events.some((event) => isStaleAfter(nestId, event, queryKey));
}
