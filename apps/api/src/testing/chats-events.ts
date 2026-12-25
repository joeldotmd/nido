import { ChatsEventSchema, type ChatsEvent } from "@nido/chats/contract";

/** The Chats events in a block an event stream read: each one's ID and data. */
export function chatsEvents(block: string): { id: string; data: ChatsEvent }[] {
  return block
    .split("\n\n")
    .filter((each) => each.includes("event: chats"))
    .map((each) => ({
      id: /^id: (.*)$/m.exec(each)?.[1] ?? "",
      data: ChatsEventSchema.parse(JSON.parse(/^data: (.*)$/m.exec(each)?.[1] ?? "null")),
    }));
}
