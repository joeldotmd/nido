import { z } from "zod";
import {
  AgentIdSchema,
  CountSchema,
  FileChangesSchema,
  ItemIdSchema,
  KeySchema,
  LabelSchema,
  TimeSchema,
  TurnIdSchema,
} from "./basics";
import { MessageFileSchema } from "./attachments";
import { ChatsLimits } from "./limits";

const TextSchema = z.string().max(ChatsLimits.textChars);

/** Every row in a chat has a stable ID: the long list measures and keeps rows by it. */
const itemBase = {
  id: ItemIdSchema,
  /** The turn the row belongs to; null for a row between turns. */
  turnId: TurnIdSchema.nullable(),
};

/** Your message. */
const MessageItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("message"),
  turnId: TurnIdSchema,
  /** Empty when the message holds only files. */
  text: TextSchema,
  /** Omitted when the message has none. */
  files: z.array(MessageFileSchema).max(ChatsLimits.messageFiles).optional(),
  sentAt: TimeSchema,
});

/** The agent's text. It grows while the reply streams. */
const ReplyTextItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("reply-text"),
  text: TextSchema,
});

/** The kinds of tool call ACP names. */
export const StepKindSchema = z.enum([
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "switch-mode",
  "other",
]);

export const StepStatusSchema = z.enum(["pending", "running", "finished", "failed", "stopped"]);

/**
 * A step row's status: the agent's, or Chats' own while the step's permission request is open
 * ("waiting") and once the user denied it ("denied"). A denied step's row isn't shown: the record
 * row after it says what happened.
 */
export const StepItemStatusSchema = z.enum([...StepStatusSchema.options, "waiting", "denied"]);

/** One tool call. Its request and response stay on the server until the row opens. */
const StepItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("step"),
  stepKind: StepKindSchema,
  title: z.string().min(1).max(ChatsLimits.stepTitleChars),
  status: StepItemStatusSchema,
  startedAt: TimeSchema,
  endedAt: TimeSchema.nullable(),
});

const ThinkingItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("thinking"),
  text: TextSchema,
  startedAt: TimeSchema,
  endedAt: TimeSchema.nullable(),
});

/** A finished turn folded to one row: "Worked for 48s · 9 steps · 1 failed". */
const SummaryItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("summary"),
  durationMs: CountSchema,
  steps: CountSchema,
  failedSteps: CountSchema,
});

/** How the user answered a request. */
export const RequestAnswerSchema = z.enum(["allow-once", "deny"]);
export type RequestAnswer = z.infer<typeof RequestAnswerSchema>;

/** What stays in the chat once a request is answered: "Allowed once: edit login.ts". */
const RecordItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("record"),
  answer: RequestAnswerSchema,
  title: z.string().min(1).max(ChatsLimits.stepTitleChars),
  /** The agent ended the turn on this answer, as Codex does on a deny. */
  endedTurn: z.boolean(),
});

/** The agent's plan, ticked off as it works. */
const PlanItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("plan"),
  entries: z
    .array(
      z.strictObject({
        text: z.string().min(1).max(ChatsLimits.stepTitleChars),
        status: z.enum(["pending", "in-progress", "completed"]),
      }),
    )
    .max(ChatsLimits.windowItems),
});

/** "Switched to Codex". */
const DividerItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("divider"),
  agent: AgentIdSchema,
});

/** Something that happened to the chat: a hand-off, a rewind, a change made outside Chats. */
const EventItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("event"),
  text: TextSchema.min(1),
});

/** A quiet row: the agent's own notices, or why a reply ended early. */
const NoticeItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("notice"),
  tone: z.enum(["info", "warning", "error"]),
  text: TextSchema.min(1),
});

/** The files a turn changed, each opening its diff. */
const FilesItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("files"),
  files: FileChangesSchema,
});

/** A worktree's setup steps, such as "Running bun install". */
const SetupItemSchema = z.strictObject({
  ...itemBase,
  kind: z.literal("setup"),
  steps: z
    .array(z.strictObject({ title: LabelSchema, status: StepStatusSchema }))
    .max(ChatsLimits.windowItems),
});

export const TimelineItemSchema = z.discriminatedUnion("kind", [
  MessageItemSchema,
  ReplyTextItemSchema,
  StepItemSchema,
  ThinkingItemSchema,
  SummaryItemSchema,
  RecordItemSchema,
  PlanItemSchema,
  DividerItemSchema,
  EventItemSchema,
  NoticeItemSchema,
  FilesItemSchema,
  SetupItemSchema,
]);
export type TimelineItem = z.infer<typeof TimelineItemSchema>;
export type TimelineItemKind = TimelineItem["kind"];

/** A request the agent is waiting on, shown in the dock until it's answered. */
export const PendingRequestSchema = z.strictObject({
  id: KeySchema,
  turnId: TurnIdSchema,
  kind: z.literal("permission"),
  /** The agent's own title for it. */
  title: z.string().min(1).max(ChatsLimits.stepTitleChars),
  text: TextSchema.nullable(),
  openedAt: TimeSchema,
});
export type PendingRequest = z.infer<typeof PendingRequestSchema>;
