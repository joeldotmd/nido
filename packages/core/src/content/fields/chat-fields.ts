// A chat's transcript holds fields Chats writes at each message. They aren't the person's fields,
// so they don't show as fields, and a value save leaves them to Chats.

import { isPlainObject } from "../../settings/settings-evaluate.js";

/** The schema Chats writes at the top of a chat's transcript. */
const CHAT_TRANSCRIPT_SCHEMA = "nido.chat-transcript.v1";

/**
 * A chat's own fields, which Chats writes: any of them on disk is Chats' to write or leave out
 * (`archived`). Every other field is the person's, set on the chat.
 */
export const CHAT_FIELDS: ReadonlySet<string> = new Set([
  "type",
  "schema",
  "conversation_id",
  "provider",
  "title",
  "created",
  "folder",
  "archived",
]);

/** Whether `name` is one of Chats' own fields in the frontmatter `data`, a chat's transcript's. */
export const isChatsOwnField = (data: unknown, name: string) =>
  isPlainObject(data) && data.schema === CHAT_TRANSCRIPT_SCHEMA && CHAT_FIELDS.has(name);
