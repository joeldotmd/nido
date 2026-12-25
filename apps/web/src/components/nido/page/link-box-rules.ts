import { schemeLinkTarget } from "@nido/core/markdown-reader";
import { BROKEN_REASONS, type BrokenReason } from "./page-document-to-tiptap";
import { TYPING_PAUSE_MS } from "./use-page-saving";

/** The reasons the Link box refuses an address for: the kinds of link Nido never opens. */
export type LinkBoxRefusal = Extract<BrokenReason, "unsafe-scheme" | "local-file" | "office-app">;

/** What the Link box's field holds: a link to write, an address it refuses, or text. */
export type LinkBoxReading =
  { kind: "link"; href: string } | { kind: "refused"; reason: LinkBoxRefusal } | { kind: "text" };

/** Typed text counts as a web address when it starts with this, without its link kind. */
const WWW = /^www\./iu;

/** A host name as the browser writes it: "www." and then labels of letters, digits and hyphens. */
const WWW_HOST = /^www(?:\.[a-z\d](?:[a-z\d-]*[a-z\d])?)+$/u;

/**
 * Whether a "www." address has no spaces and a real host name, as the browser reads it with
 * `https://` in front.
 */
function isWwwAddress(address: string): boolean {
  if (/\s/u.test(address)) return false;
  try {
    return WWW_HOST.test(new URL(`https://${address}`).hostname);
  } catch {
    return false;
  }
}

/**
 * Text starting with a link kind, such as `https:` or `tel:`, is a link, and so is "www." with a
 * host name, saved with `https://` in front. A kind Nido never opens is refused. It's read as the
 * Page's links are (`schemeLinkTarget`), so a disguised one is refused too. Anything else is text,
 * `example.com` included.
 */
export function readLinkBox(value: string): LinkBoxReading {
  const address = value.trim();
  if (WWW.test(address)) {
    return isWwwAddress(address) ? { kind: "link", href: `https://${address}` } : { kind: "text" };
  }
  const target = schemeLinkTarget(address);
  if (target === null) return { kind: "text" };
  if (target.kind === "external") return { kind: "link", href: address };
  if (target.kind === "broken") {
    const { reason } = target;
    if (reason === "unsafe-scheme" || reason === "local-file" || reason === "office-app") {
      return { kind: "refused", reason };
    }
  }
  return { kind: "text" };
}

/** The line the Link box shows under a refused address: the reason its link would give. */
export const refusalShown = (reason: LinkBoxRefusal) => BROKEN_REASONS[reason];

/**
 * How long typing pauses before a refused address's reason shows, pasted or typed, so it never
 * flickers in letter by letter.
 */
export const REFUSAL_PAUSE_MS = TYPING_PAUSE_MS;
