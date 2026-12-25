import { z } from "zod";
import {
  ConversationIdSchema,
  ThreadHeadSchema,
  TimelineItemSchema,
  TimeSchema,
  TurnRecordSchema,
  type ThreadHead,
  type TimelineItemKind,
  type TurnStatus,
} from "../../contract";

const timelineItemKinds = TimelineItemSchema.options.map((option) => option.shape.kind.value);

/** A turn as its transcript markers carry it. Checkpoints and `agentFiles` live in thread state. */
export const IndexedTurnSchema = TurnRecordSchema.omit({
  checkpointBefore: true,
  checkpointAfter: true,
  agentFiles: true,
});
export type IndexedTurn = z.infer<typeof IndexedTurnSchema>;

/**
 * Index transcript frontmatter and turns in file order, including each row's kind. Derive stable
 * row IDs from the turn ID and zero-based position (`<turn-id>:<n>`) so rereading the transcript
 * produces the same IDs.
 */
export const IndexedTranscriptSchema = z.strictObject({
  id: ConversationIdSchema,
  title: ThreadHeadSchema.shape.title,
  folder: ThreadHeadSchema.shape.folder,
  createdAt: TimeSchema,
  archived: z.boolean(),
  turns: z
    .array(
      z.strictObject({
        record: IndexedTurnSchema,
        rows: z.array(z.literal(timelineItemKinds)),
      }),
    )
    .refine(
      (turns) => new Set(turns.map(({ record }) => record.id)).size === turns.length,
      "A turn appears more than once.",
    ),
});
export type IndexedTranscript = z.infer<typeof IndexedTranscriptSchema>;

/** One chat in the list. */
export type ChatListEntry = Pick<
  ThreadHead,
  "id" | "title" | "folder" | "createdAt" | "lastActivityAt" | "archived" | "agents" | "turns"
> & {
  /** The last turn's status; null before the first turn. */
  lastStatus: TurnStatus | null;
};

/** One row of a chat, in the order the chat shows them. */
export type IndexedRow = { id: string; turnId: string; kind: TimelineItemKind };

/** The row ID of the row at `position` in turn `turnId`. */
export function rowId(turnId: string, position: number): string {
  return `${turnId}:${position}`;
}

/**
 * The chat's list entry. The last activity is the latest time any turn started or ended, else
 * when the chat was made. Times are compared as instants, since `…:11.5Z` sorts before `…:11Z` as
 * text.
 */
export function listEntry(transcript: IndexedTranscript): ChatListEntry {
  let lastActivityAt = transcript.createdAt;
  const agents: string[] = [];
  for (const { record } of transcript.turns) {
    for (const time of [record.startedAt, record.endedAt]) {
      if (time !== null && Date.parse(time) > Date.parse(lastActivityAt)) lastActivityAt = time;
    }
    if (!agents.includes(record.agent)) agents.push(record.agent);
  }
  return {
    id: transcript.id,
    title: transcript.title,
    folder: transcript.folder,
    createdAt: transcript.createdAt,
    lastActivityAt,
    archived: transcript.archived,
    agents,
    turns: transcript.turns.length,
    lastStatus: transcript.turns.at(-1)?.record.status ?? null,
  };
}
