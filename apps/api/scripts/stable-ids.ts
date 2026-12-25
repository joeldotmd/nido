/** IDs a run makes at random: chats' `CONV-` IDs, UUIDs, and Git commit IDs. */
const RANDOM_ID =
  /CONV-[0-9a-f]{24}|\b[0-9a-f]{8}-[0-9a-f]{4}-([0-9a-f])[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:[0-9a-f]{64}|[0-9a-f]{40})\b/g;

/**
 * Number the random IDs in `text` in order of first appearance to make recordings reproducible.
 * Keep the `CONV-` prefix and 24 hex characters for chats, the version for UUIDs and the length for
 * commit IDs. Leave IDs in `keep`, such as the Nest's, unchanged.
 */
export function stableIds(text: string, keep: ReadonlySet<string> = new Set()): string {
  const stable = new Map<string, string>();
  const counts = { chat: 0, uuid: 0, commit: 0 };
  const hex = (count: number, length: number) => count.toString(16).padStart(length, "0");
  return text.replace(RANDOM_ID, (id, version: string | undefined) => {
    if (keep.has(id)) return id;
    let found = stable.get(id);
    if (!found) {
      if (id.startsWith("CONV-")) found = `CONV-${hex(++counts.chat, 24)}`;
      else if (version) found = `00000000-0000-${version}000-8000-${hex(++counts.uuid, 12)}`;
      else found = hex(++counts.commit, id.length);
      stable.set(id, found);
    }
    return found;
  });
}
