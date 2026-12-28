import path from "node:path";
import type { MessageFile } from "../../contract";
import type { ChatsHost } from "../host";
import type { IndexedTurn } from "../index/records";
import type { PlanRowEntry, Transcript, TranscriptRow, TranscriptTurn } from "./format";
import { transcriptPath } from "./place";
import { oneLine } from "./markers";
import { joinedText, trimBlankLines, turnGap, turnText } from "./write";

export type TurnStart = {
  /** The turn as it starts: `running`, with no end. */
  record: IndexedTurn;
  /** The reply's heading, such as "Claude Code". */
  agentName: string;
  message: string | null;
  /** A message with files can have empty text. */
  files?: MessageFile[];
};

export type TurnEnd = Pick<
  IndexedTurn,
  "status" | "endedAt" | "stopReason" | "context" | "cost" | "files"
>;

type ReplyRow = Exclude<TranscriptRow, { kind: "message" }>;

const isOpen = (turn: TranscriptTurn | undefined) =>
  turn?.record.status === "running" || turn?.record.status === "waiting";

/**
 * Only the last turn can change. Copy it so later writes leave this snapshot intact.
 */
function copyOf({ head, turns }: Transcript): Transcript {
  const last = turns.at(-1);
  return { head: { ...head }, turns: last ? [...turns.slice(0, -1), structuredClone(last)] : [] };
}

/**
 * One chat's transcript in its Nest. It writes the whole file through the host's transcript
 * writer when the user's message is sent, at the end of each step, and when the turn ends, and
 * never on a timer: each write is a change the Nest's monitor catalogs. The live text between
 * writes stays in the thread's `events.jsonl`. Writes run one at a time. Changes made during a
 * write share the next one, which uses the latest text when it starts.
 */
export class TranscriptFile {
  readonly path: string;
  #transcript: Transcript;
  /** Resolves when the last queued write finishes, even if it fails. */
  #writes: Promise<unknown> = Promise.resolve();
  /** The write that hasn't started yet. */
  #waiting: Promise<void> | null = null;
  /** Cached Markdown for the first `turns` turns. These turns can no longer change. */
  #ended = { turns: 0, text: "" };

  constructor(
    private readonly host: Pick<ChatsHost, "writeTranscript">,
    /** The Nest open when the chat started. */
    readonly nestId: string,
    transcript: Transcript,
  ) {
    this.#transcript = copyOf(transcript);
    this.path = transcriptPath(transcript.head.id, transcript.head.createdAt);
  }

  /** Treat this snapshot as read-only. It shares earlier turns with the writer. */
  get transcript(): Transcript {
    return copyOf(this.#transcript);
  }

  /** The first turn creates the file. Pass `null` for the message only on a retry. */
  async begin({ record, agentName, message, files = [] }: TurnStart): Promise<void> {
    const turns = this.#transcript.turns;
    if (!isOpen({ record, agentName, rows: [] })) throw new Error("A new turn must be running.");
    if (isOpen(turns.at(-1))) throw new Error("The last turn hasn't ended.");
    if (!oneLine(agentName)) throw new Error("A turn needs its agent's name.");
    const empty = !trimBlankLines(message ?? "") && files.length === 0;
    if (record.retryOf === undefined ? empty : message !== null || files.length > 0) {
      throw new Error("A turn needs a message, and a retry has none.");
    }
    if (turns.some((turn) => turn.record.id === record.id)) {
      throw new Error(`Turn ${record.id} is already in the transcript.`);
    }
    turns.push({
      record: { ...record },
      agentName,
      rows:
        message === null
          ? []
          : [{ kind: "message", text: message, ...(files.length > 0 && { files }) }],
    });
    return this.#write();
  }

  /**
   * At the end of a step: the reply's text that came before it, then its step line or record.
   * Text right after text joins it, as one row.
   */
  async step(turnId: string, rows: readonly ReplyRow[]): Promise<void> {
    this.#add(this.#openTurn(turnId), rows);
    return this.#write();
  }

  /**
   * Update the existing list in memory. The next transcript write saves it in the same row
   * so later rows keep their IDs.
   */
  plan(turnId: string, entries: readonly PlanRowEntry[]): void {
    const row = this.#openTurn(turnId).rows.findLast(({ kind }) => kind === "plan");
    if (row?.kind === "plan") row.entries = entries.map((entry) => ({ ...entry }));
  }

  /** At the end of the turn: the reply's last text, then the end marker with the turn's record. */
  async end(turnId: string, end: TurnEnd, rows: readonly ReplyRow[] = []): Promise<void> {
    const turn = this.#openTurn(turnId);
    if (end.status === "running" || end.status === "waiting") {
      throw new Error(`A turn can't end as ${end.status}.`);
    }
    this.#add(turn, rows);
    turn.record = { ...turn.record, ...end };
    return this.#write();
  }

  #openTurn(turnId: string): TranscriptTurn {
    const turn = this.#transcript.turns.at(-1);
    if (!turn || turn.record.id !== turnId || !isOpen(turn)) {
      throw new Error(`Turn ${turnId} isn't the running turn.`);
    }
    return turn;
  }

  /** Rows the file would leave out, such as blank text, are left out here too, so IDs match. */
  #add(turn: TranscriptTurn, rows: readonly ReplyRow[]): void {
    for (const row of rows) {
      const last = turn.rows.at(-1);
      if (row.kind === "reply-text" && last?.kind === "reply-text") last.text += row.text;
      else if (row.kind === "reply-text" && !trimBlankLines(row.text)) continue;
      else if ((row.kind === "event" || row.kind === "notice") && !oneLine(row.text)) continue;
      else turn.rows.push({ ...row });
    }
  }

  /** Rebuild the last turn on every write. Cache its Markdown once the next turn starts. */
  #text(): string {
    const { head, turns } = this.#transcript;
    const folder = path.posix.dirname(this.path);
    const last = turns.at(-1);
    if (!last) return joinedText(head, []);
    const added = turns.slice(this.#ended.turns, -1).map((turn) => turnText(turn, folder));
    if (added.length > 0) {
      const before = this.#ended.turns > 0 ? [this.#ended.text] : [];
      this.#ended = { turns: turns.length - 1, text: [...before, ...added].join(turnGap) };
    }
    const ended = this.#ended.turns > 0 ? [this.#ended.text] : [];
    return joinedText(head, [...ended, turnText(last, folder)]);
  }

  /** Resolves once the file holds everything added so far. */
  #write(): Promise<void> {
    if (this.#waiting) return this.#waiting;
    const write = this.#writes.then(async () => {
      this.#waiting = null;
      await this.host.writeTranscript(this.nestId, this.path, this.#text());
    });
    this.#waiting = write;
    // Each caller gets the error, but the next write can still run.
    this.#writes = write.catch(() => undefined);
    return write;
  }
}
