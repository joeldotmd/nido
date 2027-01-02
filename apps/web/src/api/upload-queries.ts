import type { QueryKey } from "@tanstack/react-query";
import type {
  NestChangeEvent,
  UploadChoice,
  UploadClash,
  UploadItem,
  UploadResult,
} from "@nido/core/content-contract";
import { apiSendForm, apiSendLabelled } from "./api-client";
import { isUploadClashes, isUploadResult } from "./api-guards";
import { nestPath } from "./content-queries";
import { seenField, type SeenPath } from "./readings";
import { isStaleAfter } from "./nest-changes";

/** A file to upload: where it goes, relative to the folder it's uploaded into, and its bytes. */
export type UploadEntry = { path: string; file: File };

/**
 * Which of `items`' names are taken in `folder`, Nest-relative (`.` for the top level), sent with
 * the folder's reading.
 * Send `reading` back with Replace or Merge so the API can check that the same item still has the
 * name.
 */
export async function findUploadClashes(
  nestId: string,
  folder: SeenPath,
  items: UploadItem[],
): Promise<{ clashes: UploadClash[]; reading: string | null }> {
  const { body, label } = await apiSendLabelled(
    "POST",
    nestPath(nestId, "/uploads/clashes"),
    { folder: folder.path, ...seenField(folder, "folderSeen"), items },
    isUploadClashes,
  );
  return { clashes: body.clashes, reading: label };
}

/**
 * The order matters: the API reads the `plan` first, then a `path` before each `file`.
 * `takenSeen` maps each name to the reading from the conflict the user answered.
 */
export function sendUpload(
  nestId: string,
  folder: SeenPath,
  choices: Record<string, UploadChoice>,
  takenSeen: Record<string, string>,
  entries: UploadEntry[],
): Promise<UploadResult> {
  const form = new FormData();
  const plan = {
    folder: folder.path,
    ...seenField(folder, "folderSeen"),
    choices,
    ...(Object.keys(takenSeen).length > 0 && { takenSeen }),
    folders: [],
  };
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
