/**
 * A chat's route, `/n/<nest>/chats/<chat id>`. A single word after the Nest is always Nido's own,
 * so no item can have this address.
 */
export const CHAT_ROUTE = "/n/$nest/chats/$chatId";

/** A chat's address in the Nest whose address segment is `nest`. */
export const chatLink = (nest: string, chatId: string) =>
  ({ to: CHAT_ROUTE, params: { nest, chatId } }) as const;

/** The New chat route, `/n/<nest>/chats/new`; `?in=` is the Explorer's folder as it opened. */
export const NEW_CHAT_ROUTE = "/n/$nest/chats/new";

/**
 * `in` records the folder open in the Explorer. The other fields preserve the folder,
 * agent, model, effort, and mode chosen for the new chat across tab switches.
 */
export interface NewChatSearch {
  in?: string;
  folder?: string;
  agent?: string;
  model?: string;
  effort?: string;
  mode?: string;
}

/** Reads a New chat address's search, keeping only its text values. */
export function newChatSearch(search: Record<string, unknown>): NewChatSearch {
  const text = (key: keyof NewChatSearch) =>
    typeof search[key] === "string" ? { [key]: search[key] } : {};
  return {
    ...text("in"),
    ...text("folder"),
    ...text("agent"),
    ...text("model"),
    ...text("effort"),
    ...text("mode"),
  };
}

/** The New chat page, starting in the Nest folder `inFolder` when it's given. */
export const newChatLink = (nest: string, inFolder: string | null, chosen: NewChatSearch = {}) =>
  ({
    to: NEW_CHAT_ROUTE,
    params: { nest },
    search: { ...(inFolder === null ? {} : { in: inFolder }), ...chosen },
  }) as const;
