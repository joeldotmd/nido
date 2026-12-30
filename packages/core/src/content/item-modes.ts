import type { ItemSummary, ItemMode, PreviewKind } from "./content-contract.js";
import { mediaInfoFor, UNKNOWN_MEDIA_TYPE, type MediaInfo } from "./media-types.js";

/** Whether the Web has a Page mode. While it doesn't, Pages open in Contents or Source. */
export const PAGE_MODE_AVAILABLE = true;

export type ItemModes = { modes: ItemMode[]; preview: PreviewKind | null };

const PAGE_MODES: ItemMode[] = PAGE_MODE_AVAILABLE ? ["page"] : [];
const CARD: ItemModes = { modes: ["preview"], preview: "card" };

/**
 * The default mode comes first. Only files use `media`; `collection` says a page is a Collection,
 * which its folder shows as one.
 */
export function itemModes(
  item: Pick<ItemSummary, "kind" | "pageRepresentation"> & { collection?: boolean },
  media?: MediaInfo,
): ItemModes {
  if (item.kind === "page") {
    // Every Page folder offers Contents, even an empty one.
    if (item.pageRepresentation !== "page-container") {
      return { modes: [...PAGE_MODES, "source"], preview: null };
    }
    const modes: ItemMode[] = [...PAGE_MODES, "contents", "source"];
    return { modes: item.collection ? ["collection", ...modes] : modes, preview: null };
  }
  if (item.kind === "container") return { modes: ["contents"], preview: null };
  if (item.kind !== "file" || !media) return CARD;

  if (media.preview === "svg") return { modes: ["preview", "source"], preview: "svg" };
  if (media.preview === "html") return { modes: ["preview", "source"], preview: "html" };
  if (media.text) return { modes: ["source"], preview: "text" };
  return { modes: ["preview"], preview: media.preview };
}

/** Whether Core's rule knows a file by `name`: anything it doesn't know shows as plain text. */
const knownMedia = (media: MediaInfo) => media.mediaType !== UNKNOWN_MEDIA_TYPE;

/**
 * Try the literal name before restoring an extension or leading dot lost in an address. Fall back
 * to plain text.
 */
function guessMedia(name: string): MediaInfo {
  const dash = name.lastIndexOf("-");
  const dotted = dash > 0 ? `${name.slice(0, dash)}.${name.slice(dash + 1)}` : null;
  for (const candidate of [name, dotted, `.${name}`, dotted && `.${dotted}`]) {
    if (!candidate) continue;
    const media = mediaInfoFor(candidate);
    if (knownMedia(media)) return media;
  }
  return mediaInfoFor(name);
}

/**
 * Estimate the loading view from the name or address title. Unknown kinds return null. Address
 * kinds are decorative, so replace the estimate when the item arrives.
 */
export function addressModes(kind: string | undefined, name = ""): ItemModes | null {
  if (kind === "p") {
    return itemModes({
      kind: "page",
      pageRepresentation: /[.-]md$/i.test(name) ? "standalone-markdown" : "page-container",
    });
  }
  if (kind === "d") return itemModes({ kind: "container" });
  if (kind === "f") return itemModes({ kind: "file" }, guessMedia(name));
  if (kind === "r") return itemModes({ kind: "reference" });
  return null;
}
