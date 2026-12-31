import { posix } from "node:path";
import type { FileSystemDetails } from "../filesystem/filesystem.js";
import type { ItemSummary } from "./content-contract.js";
import type { IdMap } from "./id-map.js";
import { itemModes } from "./item-modes.js";
import { mediaInfoFor } from "./media-types.js";
import type { PageHead } from "./page-head-cache.js";
import { titleFromName } from "./page-title.js";
import type { DiscoveryEntry } from "./types.js";

export type ItemSummaryInput = {
  entry: DiscoveryEntry;
  details: Pick<FileSystemDetails, "size" | "mtimeMs" | "birthtimeMs">;
  /** The Page's frontmatter head; Pages only. */
  head?: PageHead;
  /** The item's ID from the identity records. A Page's Markdown record wins over its frontmatter. */
  recordId?: string;
  /** Whether the item's folder is a Collection, which makes a Markdown file there an item. */
  inCollection?: boolean;
  /** How the hidden-file rules show the item. Without it, nothing hides it. */
  hidden?: ItemSummary["hidden"];
  /** The Nest's ID owners. A copy whose ID another path owns is given no ID. */
  idMap?: IdMap;
};

function isoTime(ms: number): string {
  return new Date(ms).toISOString();
}

/** One item's summary from what the listing has already read. Reads nothing itself. */
export function itemSummary({
  entry,
  details,
  head,
  inCollection = false,
  recordId,
  hidden,
  idMap,
}: ItemSummaryInput): ItemSummary {
  const kind = "kind" in entry ? entry.kind : entry.entryKind;
  const pageRepresentation =
    "kind" in entry && entry.kind === "page" ? entry.representation : undefined;
  const folderBacked = kind === "container" || pageRepresentation === "page-container";
  // A page in folder form has a title, and so does an item in a Collection, one-file or not. Any
  // other standalone Markdown file keeps its file name.
  const named =
    pageRepresentation === "standalone-markdown"
      ? posix.basename(entry.name, posix.extname(entry.name))
      : entry.name;
  const titled =
    pageRepresentation === "page-container" ||
    (pageRepresentation === "standalone-markdown" && inCollection);
  const title = titled ? (head?.title ?? titleFromName(named)) : null;
  const hasMedia = kind === "file" || pageRepresentation === "standalone-markdown";
  const media = hasMedia ? mediaInfoFor(entry.name) : undefined;
  // Only a page folder shows as a Collection.
  const collectionLayout =
    pageRepresentation === "page-container" ? (head?.collectionLayout ?? undefined) : undefined;
  const issues: ItemSummary["issues"] = [];
  if ("entryKind" in entry && entry.entryKind === "invalid-reference") {
    issues.push({ code: "invalid-reference", message: entry.error });
  }
  if (head?.issue) issues.push({ code: "invalid-page-metadata", message: head.issue });
  let id = recordId ?? (kind === "page" ? head?.id : undefined) ?? null;
  const owner = id ? idMap?.get(id) : undefined;
  if (owner !== undefined && owner !== entry.path) {
    id = null;
    issues.push({
      code: "duplicate-id",
      message: `"${owner}" has the same ID; opening this copy gives it its own.`,
    });
  }

  return {
    kind,
    name: entry.name,
    title,
    path: entry.path,
    id,
    ...(pageRepresentation ? { pageRepresentation } : {}),
    collectionLayout,
    role: head?.role ?? null,
    size: folderBacked || details.size === undefined ? null : Number(details.size),
    modifiedAt: isoTime(details.mtimeMs ?? 0),
    createdAt: details.birthtimeMs ? isoTime(details.birthtimeMs) : null,
    mediaType: media?.mediaType ?? null,
    ...itemModes({ kind, pageRepresentation, collection: collectionLayout !== undefined }, media),
    canContain: folderBacked,
    repository: "repository" in entry && entry.repository ? { kind: "git" } : null,
    hidden: hidden ?? { gitIgnored: false, revealedBy: null },
    issues,
  };
}
