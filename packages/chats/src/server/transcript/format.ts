import type { MessageFile, RequestAnswer } from "../../contract";
import type { IndexedTranscript, IndexedTurn } from "../index/records";

/** The transcript's frontmatter: what the list shows of a chat. */
export type TranscriptHead = Pick<
  IndexedTranscript,
  "id" | "title" | "folder" | "createdAt" | "archived"
>;

/**
 * A turn starts with its message unless it's a retry. A retry has only reply rows and can
 * be empty. A message with files can omit text. Raw step requests, responses, and thinking
 * stay in thread state.
 */
export type TranscriptRow =
  | { kind: "message"; text: string; files?: MessageFile[] }
  | { kind: "reply-text"; text: string }
  | { kind: "step"; title: string }
  | { kind: "record"; answer: RequestAnswer; title: string; endedTurn: boolean }
  | { kind: "event"; text: string }
  | { kind: "notice"; tone: NoticeTone; text: string }
  | { kind: "plan"; entries: PlanRowEntry[] };

/** An entry of the agent's to-do list, as the turn left it. */
export type PlanRowEntry = { text: string; status: "pending" | "in-progress" | "completed" };

/** A notice row's tone. An `error` notice says why a reply ended early, in the agent's words. */
export type NoticeTone = "info" | "warning" | "error";

export type TranscriptTurn = {
  record: IndexedTurn;
  /** The reply's heading, such as "Claude Code". */
  agentName: string;
  rows: TranscriptRow[];
};

/** A chat's transcript: its frontmatter, then its turns in file order. */
export type Transcript = { head: TranscriptHead; turns: TranscriptTurn[] };

export const transcriptSchema = "nido.chat-transcript.v1";
