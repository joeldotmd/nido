/**
 * The text of the catalog's findings, kept apart from the scan so all of it reads alike:
 * "Unable to …", the reason, and each path in backticks.
 */

function kindWord(kind: string): string {
  if (kind === "container") return "folder";
  if (kind === "page") return "Page";
  return kind;
}

/** `a` and `b`, or `a`, `b`, and `c`, each in backticks. */
function pathList(paths: string[]): string {
  const quoted = paths.map((path) => `\`${path}\``);
  return quoted.length < 2
    ? (quoted[0] ?? "")
    : `${quoted.slice(0, -1).join(", ")}${quoted.length > 2 ? "," : ""} and ${quoted.at(-1)}`;
}

/** `invalid-content-identity`: more than one active record, with these IDs, points to `path`. */
export function severalRecordsText(path: string, ids: string[]): string {
  return `Unable to tell which ID \`${path}\` has: the records ${ids.join(", ")} all point to it.`;
}

/** `invalid-content-identity`: the record's kind no longer matches what is at `path`. */
export function recordKindChangedText(path: string, recorded: string, found: string): string {
  return `Unable to use the ID record for \`${path}\`: it was recorded as a ${kindWord(recorded)}, but it's a ${kindWord(found)} now.`;
}

/** `identity-conflict`: two or more Pages carry the same ID. */
export function duplicatePageIdText(paths: string[], id: string): string {
  return `Unable to tell ${pathList(paths)} apart: they have the same ID (${id}).`;
}

/** `identity-conflict`: the item at `path` has a different ID than before. */
export function identityChangedText(path: string, from: string, to: string): string {
  return `Unable to keep the ID of \`${path}\`: it changed from ${from} to ${to}.`;
}

/**
 * `identity-conflict`: the old layout's two folders hold different records for one ID, so the
 * migration stopped for the whole Nest.
 */
export function recordClashText(id: string): string {
  return `Unable to move the ID records into one store: \`.nido/content/${id}.json\` and \`.nido/content/items/${id}.json\` hold different records for the same ID (${id}).`;
}
