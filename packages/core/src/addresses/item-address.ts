// An item's address is `<domain>/n/<nest name>-<nest id>/<kind>/<title>-<id>`. Only the IDs decide
// what opens. The Web bundles this module, so keep imports type-only.

import type { ItemKind } from "../content/content-contract.js";

/** Page, directory (folder), file, reference. */
export type AddressKind = "p" | "d" | "f" | "r";

/** The most IDs the API's `GET /v1/items?ids=` takes in one request. */
export const MAX_IDS_PER_LOOKUP = 100;

/** The most paths the API's `POST /v1/nests/:nestId/items/facts` takes in one request. */
export const MAX_PATHS_PER_LOOKUP = 100;

const COMPACT_ID = /^[0-9a-f]{32}$/i;
const ID_SUFFIX = /(?:^|-)([0-9a-f]{32})$/i;

/** A Markdown file is a Page; symlinks and unsupported entries are files. */
export function addressKind(kind: ItemKind): AddressKind {
  if (kind === "page") return "p";
  if (kind === "container") return "d";
  if (kind === "reference" || kind === "invalid-reference") return "r";
  return "f";
}

/**
 * Keeps case and extensions, replacing runs of punctuation and spaces with a dash. Cuts at the
 * last dash that fits or splits a single long word.
 */
export function titleSlug(name: string, maxLength = 60): string {
  const slug = Array.from(name.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, ""));
  if (slug.length <= maxLength) return slug.join("");
  const boundary = slug.lastIndexOf("-", maxLength);
  return slug.slice(0, boundary > 0 ? boundary : maxLength).join("");
}

/** A UUID without its dashes: 32 hex characters. */
export function compactId(uuid: string): string {
  return uuid.replaceAll("-", "").toLowerCase();
}

/** The UUID form of 32 hex characters, or null for anything else. */
export function expandId(compact: string): string | null {
  if (!COMPACT_ID.test(compact)) return null;
  const hex = compact.toLowerCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Splits `<title>-<32 hex>` into the title and the UUID; null when it doesn't end in an ID. */
export function parseTitleAndId(segment: string): { title: string; id: string } | null {
  const match = ID_SUFFIX.exec(segment);
  const id = match && expandId(match[1] ?? "");
  return match && id ? { title: segment.slice(0, match.index), id } : null;
}

/** A Nest's address segment, `<name>-<32 hex>`. */
export function nestSegment(displayName: string, nestId: string): string {
  return `${titleSlug(displayName)}-${compactId(nestId)}`;
}
