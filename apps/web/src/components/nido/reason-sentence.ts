/**
 * Core's reason as a sentence of its own: without Core's "Unable to …:" start, with a
 * capital and a full stop.
 */
export function reasonSentence(message: string): string {
  const reason = message.replace(/^Unable to [^`:]*(?:`[^`]*`[^`:]*)*: /u, "").replace(/\.$/, "");
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
}
