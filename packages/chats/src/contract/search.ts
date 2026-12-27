import { z } from "zod";
import { CountSchema, ItemIdSchema, TurnIdSchema } from "./basics";
import { ChatsLimits } from "./limits";

export const ChatSearchQuerySchema = z.strictObject({
  /** Reject blank queries but preserve spaces around the search text. */
  q: z
    .string()
    .max(ChatsLimits.searchChars)
    .refine((words) => words.trim() !== ""),
  /** Number of matches to skip across all rows, starting with the oldest. */
  after: z.coerce.number().pipe(CountSchema).default(0),
});
export type ChatSearchQuery = z.output<typeof ChatSearchQuerySchema>;

export const ChatMatchSchema = z.strictObject({
  itemId: ItemIdSchema,
  turnId: TurnIdSchema,
  /** Zero-based position among matches in this row, even across pages. */
  place: CountSchema,
  /** Excerpt from the original row, with its spelling and accents intact. */
  text: z.string().max(ChatsLimits.searchTextChars + ChatsLimits.searchChars),
  /** Zero-based UTF-16 offset in the excerpt. Use `text.slice(start, start + length)`. */
  start: CountSchema,
  length: z.int().min(1),
});
export type ChatMatch = z.infer<typeof ChatMatchSchema>;

export const ChatSearchAnswerSchema = z.strictObject({
  /** All non-overlapping matches, including those before and after this page. */
  total: CountSchema,
  matches: z.array(ChatMatchSchema).max(ChatsLimits.searchMatches),
});
export type ChatSearchAnswer = z.infer<typeof ChatSearchAnswerSchema>;
