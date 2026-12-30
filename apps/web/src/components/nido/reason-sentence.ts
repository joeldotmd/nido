import type { CollectionAnswer } from "@nido/core/fields-contract";

/** Quote the view's name in a Core message about it. Core leaves most of them plain for the CLI. */
export const viewNameQuoted = ({ kind, name, message }: CollectionAnswer["issues"][number]) =>
  kind === "view" && name !== null && message.startsWith(`The view ${name} `)
    ? `The view “${name}”${message.slice(`The view ${name}`.length)}`
    : message;

/**
 * Core's reason as a sentence of its own: without Core's "Unable to …:" start, with a
 * capital and a full stop. A colon in a name or path isn't the end of that start.
 */
export function reasonSentence(message: string): string {
  const reason = message
    .replace(/^Unable to [^`“:]*(?:(?:`[^`]*`|“[^”]*”)[^`“:]*)*: /u, "")
    .replace(/\.$/, "");
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
}
