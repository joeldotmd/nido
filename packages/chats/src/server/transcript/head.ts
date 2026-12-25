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

/**
 * Read top-level `key: value` fields as JSON strings, single-quoted strings or plain text. Skip
 * indented lines because they belong to the preceding key, such as `nido:`. Throw on unreadable
 * lines.
 */
export function parseHeadLines(lines: readonly string[]): Map<string, string> {
  const fields = new Map<string, string>();
  for (const line of lines) {
    if (line.trim() === "" || line.trimStart().startsWith("#") || /^\s/.test(line)) continue;
    const match = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(line);
    if (!match?.[1]) throw new Error(`The frontmatter line "${line}" can't be read.`);
    fields.set(match[1], scalar((match[2] ?? "").trim()));
  }
  return fields;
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
