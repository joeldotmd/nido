import path from "node:path";
import { pathToFileURL } from "node:url";
import { mediaInfoFor } from "@nido/core";
import type { Attachment, AttachmentKind, MessageFile } from "../../contract";
import type { PromptPart } from "../acp/driver";
import type { EngineOptions } from "./options";

/** Message text can be empty if the message includes files. */
export type MessageContent = { text: string; files?: MessageFile[] };

const mediaTypes: Record<Exclude<AttachmentKind, "file">, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
};

/**
 * Save uploads one at a time so Core can number duplicate names in the Nest folder.
 * Files that fail to save have no path. The caller decides when to remove the uploads.
 */
export async function saveFiles(
  { host, uploads }: Pick<EngineOptions, "host" | "uploads">,
  nestId: string,
  folder: string,
  attachments: readonly Attachment[],
): Promise<MessageFile[]> {
  const files: MessageFile[] = [];
  for (const { id, ...file } of attachments) {
    const saved = await host.addFile(nestId, folder, file.name, uploads.read(id)).catch(() => null);
    files.push({ ...file, path: saved });
  }
  return files;
}

/** Send the message to the agent only if every file was saved. */
export const allSaved = ({ files = [] }: MessageContent) =>
  files.every((file) => file.path !== null);

/** The agent reads each saved file through its link. `nest` is the absolute path to the Nest. */
export function fileLinks(nest: string, files: readonly MessageFile[]): PromptPart[] {
  return files.flatMap((file) =>
    file.path === null
      ? []
      : [
          {
            type: "resource_link" as const,
            uri: pathToFileURL(path.join(nest, ...file.path.split("/"))).href,
            name: file.name,
            mimeType:
              file.kind === "file" ? mediaInfoFor(file.name).mediaType : mediaTypes[file.kind],
          },
        ],
  );
}
