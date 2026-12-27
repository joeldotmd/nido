import type { Attachment } from "../contract";
import { isAttachment } from "../contract/guards";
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
