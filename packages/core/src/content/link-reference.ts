import { isValidUuidv7 } from "../utils/id.js";

/** A link as a Page writes it. */
export type LinkReference =
  { kind: "markdown"; href: string; title: string | null } | { kind: "wiki"; target: string };

const NIDO_TITLE = /^nido:(.+)$/u;

/** The ID in a `nido:<UUIDv7>` link title, which Nido writes and never shows. */
export function nidoTitleId(title: string | null): string | null {
  const id = title === null ? undefined : NIDO_TITLE.exec(title)?.[1];
  return id !== undefined && isValidUuidv7(id) ? id : null;
}
