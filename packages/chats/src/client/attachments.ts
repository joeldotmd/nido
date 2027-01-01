import type { Attachment } from "../contract";
import { isAttachment, isUploadRemoved } from "../contract/guards";
import type { ByteOptions, ChatsHost } from "./host";

/** Uploads one file without sending a message. The returned ID refers to temporary storage. */
export function uploadAttachment(
  host: ChatsHost,
  file: File,
  options?: ByteOptions,
): Promise<Attachment> {
  const query = new URLSearchParams({ name: file.name });
  return host.postBytes(`/chats/attachments?${query}`, file, isAttachment, options);
}

/** Deletes an upload removed from a draft. If this fails, Chats deletes it after 7 days. */
export function discardUpload(host: ChatsHost, id: string): void {
  host.delete(`/chats/attachments/${id}`, isUploadRemoved).catch(() => {});
}
