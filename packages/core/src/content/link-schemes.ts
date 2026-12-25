import type { LinkTarget } from "./content-contract.js";

/** ASCII only, as browsers read a scheme: with `iu`, `[a-z]` would also take `ſ` and the Kelvin sign. */
const SCHEME = /^([A-Za-z][A-Za-z\d+.-]*):/u;
/**
 * These schemes can run code with access to the Nest or launch Windows tools exploited by
 * malicious links.
 */
const CODE_SCHEMES = new Set([
  "javascript",
  "data",
  "vbscript",
  "ms-msdt",
  "search-ms",
  "search",
  "ms-officecmd",
  "ms-appinstaller",
  "ms-cxh",
  "ms-cxh-full",
]);
/** Links that open a document from anywhere in an Office app, the way Follina's attack began. */
const OFFICE_SCHEMES = new Set([
  "ms-word",
  "ms-excel",
  "ms-powerpoint",
  "ms-visio",
  "ms-access",
  "ms-project",
  "ms-publisher",
  "ms-infopath",
  "ms-spd",
]);

/**
 * Reads the scheme as a browser does, so letter case, spaces or control characters around the link,
 * and tabs or newlines inside it can't disguise a dangerous one. Null when the link has none.
 */
function schemeOf(href: string): string | null {
  const url = href.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/gu, "").replace(/[\t\n\r]/gu, "");
  return SCHEME.exec(url)?.[1]?.toLowerCase() ?? null;
}

/**
 * A scheme that runs code, opens an Office app or names a local file makes a broken link. Any
 * other scheme leaves Nido. Returns null without a scheme: that's a path or a place on the Page.
 * Reads no file, so the browser can use it too.
 */
export function schemeLinkTarget(href: string): LinkTarget | null {
  const scheme = schemeOf(href);
  if (scheme === null) return null;
  if (CODE_SCHEMES.has(scheme)) return { kind: "broken", reason: "unsafe-scheme", raw: href };
  if (OFFICE_SCHEMES.has(scheme)) return { kind: "broken", reason: "office-app", raw: href };
  // Browsers block local files from HTTP pages. Treat single-letter schemes as Windows drives too.
  if (scheme === "file" || scheme.length === 1) {
    return { kind: "broken", reason: "local-file", raw: href };
  }
  return { kind: "external", href };
}
