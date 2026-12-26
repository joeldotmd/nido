import { transcriptSchema, type TranscriptHead } from "./format";

/**
 * The frontmatter's lines, between the `---` lines. Text values are JSON strings, which YAML reads
 * as the same text. Core's writer adds the `nido:` block on top.
 */
export function headLines(head: TranscriptHead): string[] {
  return [
    "type: conversation",
    `schema: ${transcriptSchema}`,
    `conversation_id: ${head.id}`,
    "provider: nido-chats",
    `title: ${JSON.stringify(head.title)}`,
    `created: ${head.createdAt}`,
    `folder: ${JSON.stringify(head.folder)}`,
    ...(head.archived ? ["archived: true"] : []),
  ];
}

/** The fields Chats writes, as `headLines` gives them. */
const ownFields: ReadonlySet<string> = new Set([
  "type",
  "schema",
  "conversation_id",
  "provider",
  "title",
  "created",
  "folder",
  "archived",
]);

/**
 * Read top-level `key: value` fields as JSON strings, single-quoted strings or plain text. Skip
 * indented lines because they belong to the preceding key, such as `nido:`. A field set on the chat
 * that this can't read, such as `Due date:` or a list, is skipped, so the chat still reads; one of
 * Chats' own throws.
 */
export function parseHeadLines(lines: readonly string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of lines) {
    if (line.trim() === "" || line.trimStart().startsWith("#") || /^\s/.test(line)) continue;
    const match = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(line);
    const key = match?.[1];
    if (key === undefined) continue;
    const value = readScalar((match?.[2] ?? "").trim());
    if (value !== null) fields.set(key, value);
    else if (ownFields.has(key)) throw new Error(`The frontmatter line "${line}" can't be read.`);
  }
  return fields;
}

/** The value's text, or null when it can't be read. */
function readScalar(value: string): string | null {
  try {
    return scalar(value);
  } catch {
    return null;
  }
}

function scalar(value: string): string {
  if (value.startsWith('"')) {
    const text: unknown = JSON.parse(value);
    if (typeof text !== "string") throw new Error(`The frontmatter value ${value} can't be read.`);
    return text;
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length > 1) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
}
