import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { InterruptionSchema } from "../../contract";
import {
  IndexedTranscriptSchema,
  IndexedTurnSchema,
  rowId,
  type IndexedRow,
  type IndexedTranscript,
  type IndexedTurn,
} from "../index/records";
import { readFiles } from "./files";
import {
  transcriptSchema,
  type PlanRowEntry,
  type Transcript,
  type TranscriptRow,
  type TranscriptTurn,
} from "./format";
import { parseHeadLines } from "./head";
import { parseMarkerLine, unescapeText, type Marker, type MarkerValue } from "./markers";
import { transcriptPath } from "./place";
import { recordPrefixes, trimBlankLines } from "./write";

export class TranscriptReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TranscriptReadError";
  }
}

/** Target time in milliseconds between pauses to handle other requests. */
const pieceMs = 8;
const markerStart = "\n<!-- nido:";

/**
 * Reads a transcript that `transcriptText` wrote, after Core's writer added its `nido:` block. The
 * markers make the turns; the text between them makes the rows. A turn with no end marker reads
 * as `interrupted`. Throws `TranscriptReadError` when the file isn't a transcript or a marker is
 * out of place.
 */
export function readTranscript(text: string): Transcript {
  try {
    const reading = read(text);
    let piece = reading.next();
    while (!piece.done) piece = reading.next();
    return piece.value;
  } catch (error) {
    throw readError(error);
  }
}

/** Like `readTranscript`, but lets other requests run between batches of turns. */
export async function readTranscriptInPieces(text: string): Promise<Transcript> {
  try {
    const reading = read(text);
    let started = performance.now();
    let piece = reading.next();
    while (!piece.done) {
      if (performance.now() - started >= pieceMs) {
        await setImmediate();
        started = performance.now();
      }
      piece = reading.next();
    }
    return piece.value;
  } catch (error) {
    throw readError(error);
  }
}

const turnMarkerStart = `${markerStart}turn `;

/**
 * Scans backward for at least `rows` rows plus one older turn so the window can tell
 * whether more history is available. Returns the full transcript if there aren't enough turns.
 */
export function readTranscriptEnd(text: string, rows: number): Transcript {
  const close = /\n---\r?(?:\n|$)/.exec(text);
  const headEnd = close ? close.index + close[0].length : text.length;
  let from = text.length;
  for (let turns = 8; ; turns *= 2) {
    for (let count = 0; count < turns && from > headEnd; count++) {
      const marker = text.lastIndexOf(turnMarkerStart, from - 1);
      // The turn starts at the heading above its marker.
      from = marker > headEnd ? text.lastIndexOf("\n", marker - 1) + 1 : 0;
    }
    if (from <= headEnd) return readTranscript(text);
    const end = readTranscript(text.slice(0, headEnd) + text.slice(from));
    const newer = end.turns.slice(1).reduce((sum, turn) => sum + turn.rows.length, 0);
    if (newer >= rows) return end;
  }
}

function readError(error: unknown): TranscriptReadError {
  if (error instanceof TranscriptReadError) return error;
  return new TranscriptReadError(error instanceof Error ? error.message : String(error));
}

type Found = { start: number; end: number; marker: Marker };

/** Yields at the start of each turn so the caller can pause between turns. */
function* read(text: string): Generator<undefined, Transcript> {
  let source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  if (/^[^\n]*\r\n/.test(source)) source = source.replaceAll("\r\n", "\n");
  if (!source.startsWith("---\n")) {
    throw new TranscriptReadError("The transcript has no frontmatter.");
  }
  let close = source.indexOf("\n---\n", 3);
  if (close === -1 && source.endsWith("\n---")) close = source.length - 4;
  if (close === -1) throw new TranscriptReadError("The transcript's frontmatter isn't closed.");
  const head = readHead(parseHeadLines(source.slice(4, close).split("\n")));

  const folder = path.posix.dirname(transcriptPath(head.id, head.createdAt));
  const turns: TranscriptTurn[] = [];
  let open: OpenTurn | undefined;
  let found = nextMarker(source, close + 4);
  while (found) {
    const { start, end, marker } = found;
    const next = nextMarker(source, end);
    const heading = source.slice(source.lastIndexOf("\n", start - 2) + 1, start - 1);
    if (startsTurnPart(marker) && !heading.startsWith("## ")) {
      throw new TranscriptReadError(`The marker \`nido:${marker.name}\` has no heading above it.`);
    }
    // The heading above a turn or reply marker belongs to the next section.
    let regionEnd = next ? next.start - 1 : source.length;
    if (next && startsTurnPart(next.marker)) regionEnd = source.lastIndexOf("\n", regionEnd - 1);
    const region = source.slice(end + 1, regionEnd);
    if (marker.name === "turn") {
      if (open) turns.push(closeTurn(open));
      open = startTurn(marker, region);
      yield;
    } else {
      addMarker(open, marker, heading.slice(3).trim(), region, folder);
    }
    found = next;
  }
  if (open) turns.push(closeTurn(open));
  return { head, turns };
}

/** Finds the first marker whose preceding newline is at or beyond `from`. */
function nextMarker(source: string, from: number): Found | null {
  for (let at = source.indexOf(markerStart, from); at !== -1;) {
    const start = at + 1;
    const lineEnd = source.indexOf("\n", start);
    const end = lineEnd === -1 ? source.length : lineEnd;
    const marker = parseMarkerLine(source.slice(start, end));
    if (marker) return { start, end, marker };
    at = source.indexOf(markerStart, end);
  }
  return null;
}

function startsTurnPart(marker: Marker): boolean {
  return marker.name === "turn" || marker.name === "reply";
}

function readHead(fields: Map<string, string>): Transcript["head"] {
  if (fields.get("schema") !== transcriptSchema) {
    throw new TranscriptReadError(`The file isn't a ${transcriptSchema} transcript.`);
  }
  const archived = fields.get("archived") ?? "false";
  if (archived !== "true" && archived !== "false") {
    throw new TranscriptReadError("`archived` is neither true nor false.");
  }
  const parsed = IndexedTranscriptSchema.pick({
    id: true,
    title: true,
    folder: true,
    createdAt: true,
    archived: true,
  }).safeParse({
    id: fields.get("conversation_id"),
    title: fields.get("title"),
    folder: fields.get("folder"),
    createdAt: fields.get("created"),
    archived: archived === "true",
  });
  if (!parsed.success) throw new TranscriptReadError("The transcript's frontmatter isn't valid.");
  return parsed.data;
}

type OpenTurn = {
  start: Record<string, MarkerValue>;
  reply?: Record<string, MarkerValue>;
  end?: Record<string, MarkerValue>;
  agentName: string;
  rows: TranscriptRow[];
};

function startTurn({ values }: Marker, region: string): OpenTurn {
  const text = textOf(region);
  if (text && values["retry-of"] !== undefined) {
    throw new TranscriptReadError("A retry has a message of its own.");
  }
  return { start: values, agentName: "", rows: text ? [{ kind: "message", text }] : [] };
}

function addMarker(
  turn: OpenTurn | undefined,
  { name, values }: Marker,
  heading: string,
  region: string,
  folder: string,
): void {
  const out = (why: string) => new TranscriptReadError(`The marker \`nido:${name}\` ${why}.`);
  if (!turn) throw out("comes before the first turn");
  if (turn.end) throw out("comes after its turn's end");
  if (name === "files") {
    const message = turn.rows[0];
    if (turn.reply) throw out("comes after the reply's start");
    if (turn.start["retry-of"] !== undefined) throw out("is in a retry");
    if (message?.kind === "message" && message.files) throw out("comes twice in one turn");
    const lines = region.split("\n").filter((line) => line.trim() !== "");
    const files = readFiles(values.list, lines, folder);
    turn.rows = [{ kind: "message", text: message?.kind === "message" ? message.text : "", files }];
    return;
  }
  if (name === "reply") {
    // Only a retry can go straight from the turn marker to the reply heading.
    if (turn.rows.length === 0 && turn.start["retry-of"] === undefined) {
      throw new TranscriptReadError("A turn has no message.");
    }
    if (turn.reply) throw out("comes twice in one turn");
    if (values.turn !== turn.start.id) throw out("names another turn");
    turn.reply = values;
    turn.agentName = heading;
    addText(turn, region);
    return;
  }
  if (!turn.reply) throw out("comes before the turn's reply");
  if (name === "end") {
    if (values.turn !== turn.start.id) throw out("names another turn");
    if (textOf(region)) throw out("has text after it");
    turn.end = values;
    return;
  }
  // The rest hold lines up to the first blank line; any text after it is the reply's.
  const blank = `\n${region}\n`.indexOf("\n\n");
  const lines = blank === -1 ? region : region.slice(0, Math.max(blank - 1, 0));
  const block = lines ? lines.split("\n") : [];
  const after = blank === -1 ? "" : region.slice(blank);
  if (name === "steps") {
    for (const line of block) {
      if (!line.startsWith("- ")) throw out("holds a line that isn't a step");
      turn.rows.push({ kind: "step", title: line.slice(2) });
    }
  } else if (name === "record") {
    const answer = values.answer;
    if (answer !== "allow-once" && answer !== "deny") throw out("has no answer");
    const prefix = `- ${recordPrefixes[answer]}`;
    if (block.length !== 1 || !block[0]?.startsWith(prefix)) throw out("has no record line");
    const endedTurn = values.ended === "true";
    turn.rows.push({ kind: "record", answer, title: block[0].slice(prefix.length), endedTurn });
  } else if (name === "event") {
    if (block.length !== 1) throw out("has no event line");
    turn.rows.push({ kind: "event", text: unescapeText(block[0] ?? "") });
  } else if (name === "notice") {
    const tone = values.tone;
    if (tone !== "info" && tone !== "warning" && tone !== "error")
      throw new TranscriptReadError(
        "Unable to read the chat transcript: the notice is missing its tone.",
      );
    if (block.length !== 1)
      throw new TranscriptReadError(
        "Unable to read the chat transcript: a notice must contain one line of text.",
      );
    turn.rows.push({ kind: "notice", tone, text: unescapeText(block[0] ?? "") });
  } else if (name === "plan") {
    const doing = values.doing ?? [];
    if (!Array.isArray(doing)) throw out("has a `doing` that isn't a list");
    const entries = block.map((line, place): PlanRowEntry => {
      const match = /^- \[([ x])\] (.*)$/s.exec(line);
      if (!match) throw out("holds a line that isn't a to-do");
      const status =
        match[1] === "x" ? "completed" : doing.includes(place + 1) ? "in-progress" : "pending";
      return { text: match[2] ?? "", status };
    });
    turn.rows.push({ kind: "plan", entries });
  } else {
    throw new TranscriptReadError(`The marker \`nido:${name}\` is unknown.`);
  }
  addText(turn, after);
}

/** The text in `region`, without blank lines around it, as it was before it was escaped. */
function textOf(region: string): string {
  return unescapeText(trimBlankLines(region));
}

function addText(turn: OpenTurn, region: string): void {
  const text = textOf(region);
  if (text) turn.rows.push({ kind: "reply-text", text });
}

function closeTurn({ start, reply = {}, end, agentName, rows }: OpenTurn): TranscriptTurn {
  const record = IndexedTurnSchema.safeParse({
    id: start.id,
    parent: start.parent === "none" ? null : start.parent,
    agent: reply.agent,
    adapterVersion: reply.adapter ?? null,
    model: reply.model ?? null,
    effort: reply.effort ?? null,
    mode: reply.mode ?? null,
    status: end ? end.status : "interrupted",
    startedAt: start.at,
    endedAt: end?.at ?? null,
    stopReason: end?.stop ?? null,
    // A newer version can name a cause this one doesn't know. The chat must still open.
    interruption: InterruptionSchema.safeParse(end?.interruption).data,
    context: end?.context ?? null,
    cost: end?.cost ?? null,
    files: end?.files ?? [],
    editOf: start["edit-of"] ?? null,
    retryOf: start["retry-of"],
  } satisfies Record<keyof IndexedTurn, unknown>);
  if (!record.success) {
    throw new TranscriptReadError(`The markers of turn ${String(start.id)} aren't valid.`);
  }
  if (!agentName) throw new TranscriptReadError(`Turn ${record.data.id} has no agent heading.`);
  return { record: record.data, agentName, rows };
}

/** The rows' IDs: the turn's ID and the row's place in the turn, so they come back the same. */
export function transcriptRows({ record, rows }: TranscriptTurn): IndexedRow[] {
  return rows.map(({ kind }, position) => ({
    id: rowId(record.id, position),
    turnId: record.id,
    kind,
  }));
}

/** What the chat index keeps of a transcript. */
export function indexedTranscript({ head, turns }: Transcript): IndexedTranscript {
  return {
    ...head,
    turns: turns.map(({ record, rows }) => ({ record, rows: rows.map(({ kind }) => kind) })),
  };
}
