import { ChatsRequestError } from "@nido/chats/server";
import type { z } from "zod";

/** `value` checked by `schema`, or an `invalid-request` error. */
export function checked<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new ChatsRequestError("invalid-request", "Unable to read the request.");
  return parsed.data;
}
