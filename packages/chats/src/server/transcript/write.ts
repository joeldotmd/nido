import path from "node:path";
import { filesBlock } from "./files";
import type { PlanRowEntry, TranscriptRow, Transcript, TranscriptTurn } from "./format";
import { headLines } from "./head";
import { escapeText, markerLine, oneLine } from "./markers";
import { transcriptPath } from "./place";

/** What a record line starts with, by the user's answer. */
export const recordPrefixes = { "allow-once": "Allowed once: ", deny: "Denied: " } as const;

/** One blank line separates blocks within and between turns. */
export const turnGap = "\n\n";

/**
 * The transcript's Markdown, without the `nido:` block that Core's writer adds. A turn without an
 * end marker is one still running, or one a crash interrupted. Text loses its leading and trailing
 * blank lines; a row with no text left is left out.
 */
export function transcriptText({ head, turns }: Transcript): string {
  const folder = path.posix.dirname(transcriptPath(head.id, head.createdAt));
  return joinedText(
    head,
    turns.map((turn) => turnText(turn, folder)),
  );
}

/** Combine the header and title with the turns in transcript order. */
export function joinedText(head: Transcript["head"], turnTexts: readonly string[]): string {
  const blocks = [`---\n${headLines(head).join("\n")}\n---`, `# ${oneLine(head.title)}`];
  return `${[...blocks, ...turnTexts].join(turnGap)}\n`;
}

/**
 * Markdown for one turn, without a trailing separator.
 * File links are relative to `folder`, the transcript's folder.
 */
export const turnText = (turn: TranscriptTurn, folder: string): string =>
  turnBlocks(turn, folder).join(turnGap);

/** A retry carries `retry-of` on the turn marker and leaves the message text out. */
function turnBlocks({ record, agentName, rows }: TranscriptTurn, folder: string): string[] {
  const message = rows[0]?.kind === "message" ? rows[0] : null;
  const messageText = message ? trimBlankLines(message.text) : "";
  const files = message?.files ?? [];
  if (record.retryOf === undefined && !messageText && files.length === 0) {
    throw new Error(`Turn ${record.id} doesn't start with a message.`);
  }
  if (record.retryOf !== undefined && message) {
    throw new Error(`Turn ${record.id} is a retry and can't have a message.`);
  }
  const replyRows = message ? rows.slice(1) : rows;
  if (!oneLine(agentName)) throw new Error(`Turn ${record.id} has no agent name.`);
  const blocks = [
    `## User\n${markerLine("turn", {
      id: record.id,
      parent: record.parent ?? "none",
      at: record.startedAt,
      "edit-of": record.editOf,
      "retry-of": record.retryOf ?? null,
    })}`,
    ...(messageText ? [escapeText(messageText)] : []),
    ...(files.length > 0 ? [filesBlock(files, folder)] : []),
    `## ${oneLine(agentName)}\n${markerLine("reply", {
      turn: record.id,
      agent: record.agent,
      adapter: record.adapterVersion,
      model: record.model,
      effort: record.effort,
      mode: record.mode,
    })}`,
  ];
  let steps: string[] = [];
  const flushSteps = () => {
    if (steps.length > 0) blocks.push([markerLine("steps"), ...steps].join("\n"));
    steps = [];
  };
  for (const row of replyRows) {
    if (row.kind === "step") {
      steps.push(`- ${oneLine(row.title)}`);
      continue;
    }
    flushSteps();
    const block = rowBlock(row, record.id);
    if (block) blocks.push(block);
  }
  flushSteps();
  if (record.status !== "running" && record.status !== "waiting") {
    blocks.push(
      markerLine("end", {
        turn: record.id,
        status: record.status,
        at: record.endedAt,
        stop: record.stopReason,
        interruption: record.interruption ?? null,
        context: record.context,
        cost: record.cost,
        files: record.files.length > 0 ? record.files : null,
      }),
    );
  }
  return blocks;
}

function rowBlock(row: Exclude<TranscriptRow, { kind: "step" }>, turnId: string): string | null {
  switch (row.kind) {
    case "message":
      throw new Error(`Turn ${turnId} has a second message.`);
    case "reply-text":
      return trimBlankLines(row.text) ? escapeText(trimBlankLines(row.text)) : null;
    case "record":
      return `${markerLine("record", { answer: row.answer, ended: row.endedTurn ? "true" : null })}\n- ${recordPrefixes[row.answer]}${oneLine(row.title)}`;
    case "event":
      return oneLine(row.text) ? `${markerLine("event")}\n${escapeText(oneLine(row.text))}` : null;
    case "notice":
      return oneLine(row.text)
        ? `${markerLine("notice", { tone: row.tone })}\n${escapeText(oneLine(row.text))}`
        : null;
    case "plan":
      return planBlock(row.entries);
  }
}

/**
 * Markdown checkboxes only distinguish done from unchecked. Store the one-based positions
 * of steps in progress in the marker’s `doing` field.
 */
function planBlock(entries: readonly PlanRowEntry[]): string {
  const doing = entries.flatMap(({ status }, place) =>
    status === "in-progress" ? [place + 1] : [],
  );
  const lines = entries.map(
    ({ text, status }) => `- [${status === "completed" ? "x" : " "}] ${oneLine(text)}`,
  );
  return [markerLine("plan", { doing: doing.length > 0 ? doing : null }), ...lines].join("\n");
}

const isSpace = (char: string | undefined) => char === " " || char === "\t";

/**
 * `text` without blank lines at its start and end, and empty when it's only spaces. Spaces at the
 * end of its last line stay.
 */
export function trimBlankLines(text: string): string {
  if (text.trim() === "") return "";
  let start = 0;
  for (let at = 0; ; start = at) {
    while (isSpace(text[at])) at++;
    if (text[at] === "\r") at++;
    if (text[at++] !== "\n") break;
  }
  let end = text.length;
  for (let at = end; ; end = at) {
    while (isSpace(text[at - 1])) at--;
    if (text[--at] !== "\n") break;
    if (text[at - 1] === "\r") at--;
  }
  return text.slice(start, end);
}
