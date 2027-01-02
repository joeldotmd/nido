import type { SendMessageAnswer } from "@nido/chats/contract";

// Only the window that sent a message moves its chat, so nothing here is stored or shared.

/** The turn that answers each message, by the message's key. */
const turns = new Map<string, string>();
/** The message that started each chat, until the chat shows it. */
const firstMessages = new Map<string, string>();

export function rememberSent({ key, turnId }: SendMessageAnswer): void {
  turns.set(key, turnId);
}

export const turnOfSent = (key: string): string | null => turns.get(key) ?? null;

export function rememberFirst(chatId: string, answer: SendMessageAnswer): void {
  rememberSent(answer);
  firstMessages.set(chatId, answer.key);
}

export const firstSent = (chatId: string): string | null => firstMessages.get(chatId) ?? null;

/** Call this once the chat is open, so that opening it again doesn't go back to its start. */
export const forgetFirst = (chatId: string): void => void firstMessages.delete(chatId);
