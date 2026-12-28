import type { Database } from "bun:sqlite";
import { FileChangesSchema, type TimelineItemKind, type TurnStatus } from "../../contract";
import {
  IndexedTranscriptSchema,
  listEntry,
  rowId,
  type ChatListEntry,
  type IndexedRow,
  type IndexedTranscript,
  type IndexedTurn,
} from "./records";
import { createTables } from "./schema";

/** A transcript left out of a rebuild, and why. */
export type SkippedTranscript = { id: string | null; reason: string };

type ChatRow = {
  id: string;
  title: string;
  folder: string;
  created_at: string;
  last_activity_at: string;
  archived: number;
  agents: string;
  turns: number;
  last_status: TurnStatus | null;
};

type TurnRow = {
  id: string;
  parent: string | null;
  agent: string;
  adapter_version: string | null;
  model: string | null;
  effort: string | null;
  mode: string | null;
  status: TurnStatus;
  started_at: string;
  ended_at: string | null;
  stop_reason: string | null;
  context_used: number | null;
  context_size: number | null;
  cost_amount: number | null;
  cost_currency: string | null;
  files: string;
  edit_of: string | null;
  retry_of: string | null;
};

type RowRow = { id: string; turn_id: string; kind: TimelineItemKind };

/**
 * One Nest's chat list and turn index, in `index.sqlite` in the Chats state folder. The
 * transcripts are the source: the engine indexes a transcript after each write to it, and the
 * whole index can be rebuilt from them (`openChatIndex`).
 */
export class ChatIndex {
  constructor(private readonly db: Database) {}

  /**
   * Create tables and load transcripts in one transaction so an interrupted rebuild leaves an
   * empty file for the next open to rebuild. Skip and report invalid transcripts and duplicate
   * chat IDs.
   */
  static build(db: Database, transcripts: Iterable<unknown>): SkippedTranscript[] {
    const index = new ChatIndex(db);
    const skipped: SkippedTranscript[] = [];
    const seen = new Set<string>();
    db.transaction(() => {
      createTables(db);
      for (const value of transcripts) {
        const parsed = IndexedTranscriptSchema.safeParse(value);
        if (!parsed.success) {
          skipped.push({ id: idOf(value), reason: parsed.error.issues[0]?.message ?? "invalid" });
        } else if (seen.has(parsed.data.id)) {
          skipped.push({ id: parsed.data.id, reason: "Another transcript has the same ID." });
        } else {
          seen.add(parsed.data.id);
          index.insert(parsed.data);
        }
      }
    })();
    return skipped;
  }

  /** Replaces what the index holds for the transcript's chat. Throws on an invalid transcript. */
  indexTranscript(transcript: IndexedTranscript): void {
    const checked = IndexedTranscriptSchema.parse(transcript);
    this.db.transaction(() => {
      for (const table of ["rows", "turns"]) {
        this.db.query(`DELETE FROM ${table} WHERE chat_id = ?`).run(checked.id);
      }
      this.db.query("DELETE FROM chats WHERE id = ?").run(checked.id);
      this.insert(checked);
    })();
  }

  /** The chats, the latest activity first. Archived chats only when asked for. */
  listChats({ archived = false }: { archived?: boolean } = {}): ChatListEntry[] {
    const where = archived ? "" : "WHERE archived = 0";
    return this.db
      .query<ChatRow, []>(`SELECT * FROM chats ${where} ORDER BY last_activity_ms DESC, id`)
      .all()
      .map((row) => ({
        id: row.id,
        title: row.title,
        folder: row.folder,
        createdAt: row.created_at,
        lastActivityAt: row.last_activity_at,
        archived: row.archived === 1,
        agents: JSON.parse(row.agents) as string[],
        turns: row.turns,
        lastStatus: row.last_status,
      }));
  }

  /** The chat's turns, in transcript order. */
  turns(chatId: string): IndexedTurn[] {
    return this.db
      .query<TurnRow, [string]>("SELECT * FROM turns WHERE chat_id = ? ORDER BY position")
      .all(chatId)
      .map((row) => ({
        id: row.id,
        parent: row.parent,
        agent: row.agent,
        adapterVersion: row.adapter_version,
        model: row.model,
        effort: row.effort,
        mode: row.mode,
        status: row.status,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        stopReason: row.stop_reason,
        context:
          row.context_used === null || row.context_size === null
            ? null
            : { used: row.context_used, size: row.context_size },
        cost:
          row.cost_amount === null || row.cost_currency === null
            ? null
            : { amount: row.cost_amount, currency: row.cost_currency },
        files: FileChangesSchema.parse(JSON.parse(row.files)),
        editOf: row.edit_of,
        ...(row.retry_of === null ? {} : { retryOf: row.retry_of }),
      }));
  }

  /** The chat's rows, in the order the chat shows them. */
  rows(chatId: string): IndexedRow[] {
    return this.db
      .query<RowRow, [string]>(
        "SELECT id, turn_id, kind FROM rows WHERE chat_id = ? ORDER BY position",
      )
      .all(chatId)
      .map((row) => ({ id: row.id, turnId: row.turn_id, kind: row.kind }));
  }

  close(): void {
    this.db.close();
  }

  private insert(transcript: IndexedTranscript): void {
    const entry = listEntry(transcript);
    this.db
      .query(
        `INSERT INTO chats VALUES ($id, $title, $folder, $createdAt, $lastActivityAt,
          $lastActivityMs, $archived, $agents, $turns, $lastStatus)`,
      )
      .run({
        id: entry.id,
        title: entry.title,
        folder: entry.folder,
        createdAt: entry.createdAt,
        lastActivityAt: entry.lastActivityAt,
        lastActivityMs: Date.parse(entry.lastActivityAt),
        archived: entry.archived ? 1 : 0,
        agents: JSON.stringify(entry.agents),
        turns: entry.turns,
        lastStatus: entry.lastStatus,
      });

    const insertTurn = this.db.query(
      `INSERT INTO turns VALUES ($chatId, $id, $position, $parent, $agent, $adapterVersion, $model,
        $effort, $mode, $status, $startedAt, $endedAt, $stopReason, $contextUsed, $contextSize,
        $costAmount, $costCurrency, $files, $editOf, $retryOf)`,
    );
    const insertRow = this.db.query(
      "INSERT INTO rows VALUES ($chatId, $id, $turnId, $position, $kind)",
    );
    let rowPosition = 0;
    transcript.turns.forEach(({ record, rows }, position) => {
      insertTurn.run({
        chatId: transcript.id,
        id: record.id,
        position,
        parent: record.parent,
        agent: record.agent,
        adapterVersion: record.adapterVersion,
        model: record.model,
        effort: record.effort,
        mode: record.mode,
        status: record.status,
        startedAt: record.startedAt,
        endedAt: record.endedAt,
        stopReason: record.stopReason,
        contextUsed: record.context?.used ?? null,
        contextSize: record.context?.size ?? null,
        costAmount: record.cost?.amount ?? null,
        costCurrency: record.cost?.currency ?? null,
        files: JSON.stringify(record.files),
        editOf: record.editOf,
        retryOf: record.retryOf ?? null,
      });
      rows.forEach((kind, place) => {
        insertRow.run({
          chatId: transcript.id,
          id: rowId(record.id, place),
          turnId: record.id,
          position: rowPosition++,
          kind,
        });
      });
    });
  }
}

function idOf(value: unknown): string | null {
  const id = typeof value === "object" && value !== null ? Reflect.get(value, "id") : undefined;
  return typeof id === "string" ? id : null;
}
