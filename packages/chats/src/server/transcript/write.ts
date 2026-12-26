import type { PlanRowEntry, TranscriptRow, Transcript, TranscriptTurn } from "./format";
import { headLines } from "./head";
import { escapeText, markerLine, oneLine } from "./markers";

/** What a record line starts with, by the user's answer. */
export const recordPrefixes = { "allow-once": "Allowed once: ", deny: "Denied: " } as const;

/**
 * The transcript's Markdown, without the `nido:` block that Core's writer adds. A turn without an
 * end marker is one still running, or one a crash interrupted. Text loses its leading and trailing
 * blank lines; a row with no text left is left out.
 */
export function transcriptText({ head, turns }: Transcript): string {
  const blocks = [`---\n${headLines(head).join("\n")}\n---`, `# ${oneLine(head.title)}`];
  for (const turn of turns) blocks.push(...turnBlocks(turn));
  return `${blocks.join("\n\n")}\n`;
}

function turnBlocks({ record, agentName, rows }: TranscriptTurn): string[] {
  const [message, ...replyRows] = rows;
  const messageText = message?.kind === "message" ? trimBlankLines(message.text) : "";
  if (!messageText) throw new Error(`Turn ${record.id} doesn't start with a message.`);
  if (!oneLine(agentName)) throw new Error(`Turn ${record.id} has no agent name.`);
  const blocks = [
    `## User\n${markerLine("turn", {
      id: record.id,
      parent: record.parent ?? "none",
      at: record.startedAt,
      "edit-of": record.editOf,
    })}`,
    escapeText(messageText),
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

/**
 * `text` without blank lines at its start and end, and empty when it's only spaces. Spaces at the
 * end of its last line stay.
 */
export function trimBlankLines(text: string): string {
  if (text.trim() === "") return "";
  return text.replace(/^(?:[ \t]*\r?\n)+/, "").replace(/(?:\r?\n[ \t]*)+$/, "");
}
