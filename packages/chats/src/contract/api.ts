// The bodies and answers of the routes a first reply needs, under `/v1/nests/:nest/chats/` and
// `/v1/chats/`. Later routes add theirs here.

import { z } from "zod";
import {
  AgentChoiceSchema,
  AgentIdSchema,
  CountSchema,
  ItemIdSchema,
  KeySchema,
  LabelSchema,
  PathSchema,
  TimeSchema,
  TurnIdSchema,
} from "./basics";
import { AttachmentSchema, MessageUploadsSchema, PageSizesSchema } from "./attachments";
import { ChatsLimits } from "./limits";
import { ThreadHeadSchema } from "./thread";
import {
  PendingRequestSchema,
  RequestAnswerSchema,
  StepItemStatusSchema,
  StepKindSchema,
  TimelineItemSchema,
} from "./timeline";
import { TurnRecordSchema } from "./turn";

/** `POST threads/:id/messages`. The device makes the key, so a retried send never sends twice. */
export const SendMessageBodySchema = z
  .strictObject({
    key: KeySchema,
    /** Can be empty when the message has files. */
    text: z.string().max(ChatsLimits.textChars),
    files: MessageUploadsSchema.optional(),
    pageSizes: PageSizesSchema.optional(),
  })
  .refine(({ text, files }) => text !== "" || files !== undefined, "A message is empty.");
export type SendMessageBody = z.infer<typeof SendMessageBodySchema>;

/** The same key always gets the same answer. `queued` when another turn is still running. */
export const SendMessageAnswerSchema = z.strictObject({
  key: KeySchema,
  turnId: TurnIdSchema,
  queued: z.boolean(),
});
export type SendMessageAnswer = z.infer<typeof SendMessageAnswerSchema>;

/** `GET threads`. */
export const ThreadListAnswerSchema = z.strictObject({
  threads: z.array(ThreadHeadSchema),
});
export type ThreadListAnswer = z.infer<typeof ThreadListAnswerSchema>;

/** `POST threads`: the first message makes the chat and its transcript. */
export const NewThreadBodySchema = z.strictObject({
  /** The working folder: a full path, or one from the home folder, `~/…`, as `POST folders` gives. */
  folder: PathSchema,
  choice: AgentChoiceSchema,
  /** Send true only if the user approves starting this chat in a risky mode. */
  allowRiskyModes: z.literal(true).optional(),
  message: SendMessageBodySchema,
});
export type NewThreadBody = z.infer<typeof NewThreadBodySchema>;

export const NewThreadAnswerSchema = z.strictObject({
  thread: ThreadHeadSchema,
  message: SendMessageAnswerSchema,
});
export type NewThreadAnswer = z.infer<typeof NewThreadAnswerSchema>;

/**
 * `POST folders`: checks a folder a new chat could work in. `computer` takes a path as typed, full
 * or starting with `~` for the home folder; `nest` takes a Nest path, such as the Explorer's folder.
 */
export const FolderCheckBodySchema = z.strictObject({
  path: PathSchema,
  in: z.enum(["computer", "nest"]),
});
export type FolderCheckBody = z.infer<typeof FolderCheckBodySchema>;

/** The folder as a chat's head names it, and `POST threads` takes it: `~/code/shop` or a full path. */
export const FolderCheckAnswerSchema = z.strictObject({ folder: PathSchema });
export type FolderCheckAnswer = z.infer<typeof FolderCheckAnswerSchema>;

/** `GET threads/:id`. */
export const ThreadAnswerSchema = z.strictObject({ thread: ThreadHeadSchema });
export type ThreadAnswer = z.infer<typeof ThreadAnswerSchema>;

/** `GET threads/:id/timeline?before=&limit=`, as the query string has it. */
export const TimelineQuerySchema = z.strictObject({
  /**
   * Send the ID of the oldest item that isn't a to-do list. Using an appended list would
   * skip the rows between it and the window. The next window may include the same list.
   */
  before: ItemIdSchema.optional(),
  limit: z.coerce.number().pipe(z.int().min(1).max(ChatsLimits.windowItems)).default(50),
});
export type TimelineQuery = z.output<typeof TimelineQuerySchema>;

/** Items come newest first. The window also includes retries with no rows after a visible turn. */
export const TimelineWindowSchema = z.strictObject({
  /** The oldest reply may have its to-do list appended as one extra item. */
  items: z.array(TimelineItemSchema).max(ChatsLimits.windowItems + 1),
  turns: z.array(TurnRecordSchema).max(ChatsLimits.windowItems),
  /** Requests waiting in the dock, so a reload shows them again. */
  requests: z.array(PendingRequestSchema).max(ChatsLimits.windowItems),
  /** Older items exist before this window. */
  hasMore: z.boolean(),
  /** The chat's last event number in this answer; the live stream continues after it. */
  seq: z.int().min(0),
  /** The service generates a new ID on each start. Send it back with `seq` when requesting updates. */
  start: z.uuid(),
});
export type TimelineWindow = z.infer<typeof TimelineWindowSchema>;

/** One step's details: what the agent asked a tool to do, and what came back. */
export const StepDetailSchema = z.strictObject({
  /** The step row's ID in the timeline. */
  id: ItemIdSchema,
  turnId: TurnIdSchema,
  kind: StepKindSchema,
  title: z.string().min(1).max(ChatsLimits.stepTitleChars),
  /** The request as the agent sent it, as text: JSON for most agents. */
  request: z.string().nullable(),
  /**
   * The response as the agent sent it, as text, cut at `stepResponseBytes`. A command's response
   * is its output.
   */
  response: z.string().max(ChatsLimits.stepResponseBytes).nullable(),
  /** Set when the response was cut: its full size, in bytes. */
  responseCut: z.strictObject({ bytes: CountSchema }).nullable(),
  /** The places in files the step points to. */
  locations: z
    .array(z.strictObject({ path: PathSchema, line: z.int().min(1).nullable() }))
    .max(ChatsLimits.filesPerTurn),
  status: StepItemStatusSchema,
  startedAt: TimeSchema,
  endedAt: TimeSchema.nullable(),
});
export type StepDetail = z.infer<typeof StepDetailSchema>;

/** `GET threads/:id/steps/:stepId`. */
export const StepAnswerSchema = z.strictObject({ step: StepDetailSchema });
export type StepAnswer = z.infer<typeof StepAnswerSchema>;

/** `POST threads/:id/stop`. `turnId` is null when nothing was running. */
export const StopAnswerSchema = z.strictObject({ turnId: TurnIdSchema.nullable() });
export type StopAnswer = z.infer<typeof StopAnswerSchema>;

/** `POST threads/:id/requests/:requestId`. */
export const RequestAnswerBodySchema = z.strictObject({ answer: RequestAnswerSchema });
export type RequestAnswerBody = z.infer<typeof RequestAnswerBodySchema>;

export const RequestAnsweredSchema = z.strictObject({
  requestId: KeySchema,
  answer: RequestAnswerSchema,
});
export type RequestAnswered = z.infer<typeof RequestAnsweredSchema>;

/**
 * Who asked for an install: a person on Nido's own screens, which mark their requests, or anything
 * else, which counts as an agent. Shown only; it grants nothing.
 */
export const InstallAskerSchema = z.enum(["screen", "agent"]);
export type InstallAsker = z.infer<typeof InstallAskerSchema>;

/**
 * The adapter Chats installed for an agent into its own state folder. Only a version recorded there
 * counts as installed: a copy anywhere else never does.
 */
export const AgentAdapterSchema = z.strictObject({
  state: z.enum(["not-installed", "installing", "installed"]),
  /** The version Chats runs, once one is installed. */
  version: LabelSchema.nullable(),
  /** The version the ACP Registry lists, from Chats' last read of it; null before the first. */
  listedVersion: LabelSchema.nullable(),
  /** When the installed version was installed and who asked; null for an install from before. */
  installedAt: TimeSchema.nullable(),
  askedBy: InstallAskerSchema.nullable(),
});
export type AgentAdapter = z.infer<typeof AgentAdapterSchema>;

/**
 * An agent Chats knows. `name` is the agent's, as the ACP Registry names it; `programName` is its
 * own program's on the computer, such as Claude Code for Claude Agent. `version` and `status` are
 * about that program: `too-old` means the installed program is older than its adapter needs.
 * `adapter` is the adapter Chats installed; null for an agent Chats doesn't install, which runs as
 * it is.
 */
export const AgentSummarySchema = z.strictObject({
  id: AgentIdSchema,
  name: LabelSchema,
  /** Use this name in the bypass warning. Fall back to `name` if absent. */
  shortName: LabelSchema.optional(),
  programName: LabelSchema,
  /** The installed program's version, when it's installed. */
  version: LabelSchema.nullable(),
  status: z.enum(["ready", "not-installed", "too-old"]),
  adapter: AgentAdapterSchema.nullable(),
});
export type AgentSummary = z.infer<typeof AgentSummarySchema>;

/** `GET /v1/chats/agents`. */
export const AgentListAnswerSchema = z.strictObject({
  agents: z.array(AgentSummarySchema).max(ChatsLimits.windowItems),
});
export type AgentListAnswer = z.infer<typeof AgentListAnswerSchema>;

/** `POST /v1/chats/agents/:agentId/install`. Nido's own screens send `fromScreen`. */
export const AgentInstallBodySchema = z.strictObject({ fromScreen: z.literal(true).optional() });
export type AgentInstallBody = z.infer<typeof AgentInstallBodySchema>;

/**
 * `POST /v1/chats/agents/:agentId/install` and `DELETE` at the same address: the agent's adapter
 * once the install has started, or once it was canceled.
 */
export const AgentInstallAnswerSchema = z.strictObject({ adapter: AgentAdapterSchema });
export type AgentInstallAnswer = z.infer<typeof AgentInstallAnswerSchema>;

/** The turn ID identifies the message to resend. The key identifies the new attempt. */
export const RetryTurnBodySchema = z.strictObject({ key: KeySchema });
export type RetryTurnBody = z.infer<typeof RetryTurnBodySchema>;

/**
 * GET and DELETE on `/queue/:key` return the full text of a waiting message. DELETE also
 * removes it. After removal, GET returns 409 (`message-not-waiting`).
 *
 * The service keeps the last 10 messages taken back in each open chat until the chat closes
 * or the service restarts. Repeating DELETE for one of them returns the same text, even from
 * another device. Otherwise, both methods return 409 for messages outside the queue.
 * If the chat still has the key among its sent messages, the error is "Message already sent."
 * For all other keys, it's "Message not found."
 */
export const WaitingMessageAnswerSchema = z.strictObject({
  text: z.string().max(ChatsLimits.textChars),
  /** Undo send returns the original uploads so the client can send them again. */
  files: z.array(AttachmentSchema).max(ChatsLimits.messageFiles).optional(),
});
export type WaitingMessageAnswer = z.infer<typeof WaitingMessageAnswerSchema>;

/**
 * POST `/queue/:key/send-now` moves the message to the front of the queue. It stops the
 * current reply only if `turnId` identifies the reply on screen when the user tapped.
 * If the page has no reply ID, it sends null. This stops only a reply that's still starting
 * and that no page shows yet. Only the first Send now for a reply chooses the next message.
 * `StopAnswer` gives the stopped turn's ID or null.
 */
export const SendNowBodySchema = z.strictObject({ turnId: TurnIdSchema.nullable() });
export type SendNowBody = z.infer<typeof SendNowBodySchema>;
