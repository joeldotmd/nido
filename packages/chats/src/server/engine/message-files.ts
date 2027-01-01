import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mediaInfoFor } from "@nido/core";
import type { Attachment, AttachmentKind, MessageFile, PageSizes } from "../../contract";
import type { PromptPart } from "../acp/driver";
import { isInside } from "../permissions/paths";
import { imageSize } from "./image-size";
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

/** Use the browser's page dimensions only for the matching PDF upload. */
export function withPageSize(file: Attachment, pageSizes: PageSizes): Attachment {
  const page = file.kind === "pdf" && pageSizes.find(({ id }) => id === file.id);
  if (!page) return file;
  return { ...file, dimensions: { width: page.width, height: page.height } };
}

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

/**
 * Claude's strictest limits across platforms are 5 MB per base64-encoded image and 3000 pixels
 * per side once a session has more than 20 images. The session keeps each image, so an oversized
 * image would also cause every later turn to fail.
 */
const imageBytes = 3_750_000;
const imagePixels = 3000;
/** Version 2 sends all images in a message back on one line, subject to `agentMessageMaxBytes`. */
const messageImageBytes = 2 * imageBytes;

/**
 * Adds each image that fits after its link so the agent can see it without opening the file.
 * The link gives the agent the path it needs to edit or copy the file.
 * Send only a link if the file is outside `nest`, even if a symlink inside points to it.
 */
export async function withImages(
  nest: string,
  links: readonly PromptPart[],
): Promise<PromptPart[]> {
  const parts: PromptPart[] = [];
  let left = messageImageBytes;
  for (const link of links) {
    parts.push(link);
    if (link.type !== "resource_link" || !link.mimeType.startsWith("image/")) continue;
    const bytes = await smallFile(nest, link.uri, Math.min(left, imageBytes));
    const size = bytes && imageSize(bytes);
    if (!size || Math.max(size.width, size.height) > imagePixels) continue;
    left -= bytes.length;
    parts.push({ type: "image", data: bytes.toString("base64"), mimeType: size.mimeType });
  }
  return parts;
}

/** Returns the file's bytes or null if it's outside `nest`, over `most` bytes, or unreadable. */
async function smallFile(nest: string, uri: string, most: number): Promise<Buffer | null> {
  try {
    const file = await realpath(fileURLToPath(uri));
    if (!isInside(await realpath(nest), file)) return null;
    return (await stat(file)).size > most ? null : await readFile(file);
  } catch {
    return null;
  }
}
