import type { FileSystem, FileSystemDetails } from "../filesystem/filesystem.js";
import { isStampTrusted } from "../filesystem/stamp-trust.js";
import type { ItemRole } from "./content-contract.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import { invalidPageMetadataMessage, nidoMetadataFrom } from "./page-metadata.js";
import type { ViewLayout } from "./fields/collection-views.js";
import { readCollection } from "./fields/collection.js";
import { savedTitle } from "./page-title.js";

/** What a listing needs from a Page's frontmatter. */
export type PageHead = {
  id: string | null;
  role: ItemRole | null;
  /** The frontmatter's `title:`, beside the `nido:` block; null when it has none. */
  title: string | null;
  /** Why the `nido:` block is invalid, or null when it's fine or absent. */
  issue: string | null;
  /**
   * Use the first readable view's layout, or `table` if the Collection has no readable views. Return
   * null for other pages.
   */
  collectionLayout: ViewLayout | null;
};

/**
 * Share parsed heads by file path within a process. Record whether the revision was trustworthy at
 * read time.
 */
export type PageHeadCache = Map<string, { revision: string; trusted: boolean; head: PageHead }>;

/** A file's `size:mtimeNs`, which changes whenever its content does. */
export function detailsRevision(details: Pick<FileSystemDetails, "size" | "mtimeNs">): string {
  return `${details.size}:${details.mtimeNs}`;
}

export function createPageHeadCache(): PageHeadCache {
  return new Map();
}

export type PageHeadFileSystem = Pick<FileSystem, "readText" | "readByteChunks">;

// Frontmatter longer than this is reported, not read.
const HEAD_LIMIT_BYTES = 64 * 1024;
// `readText` keeps a leading BOM; the streamed read drops it.
const OPENING = /^\uFEFF?---[ \t]*\r?\n/;
// A closing line with its line break. The opening has no line break before it, so it never matches.
const CLOSING = /\r?\n---[ \t]*\r?\n/;

/**
 * Read up to 64 KiB. Unless `withText` is set, stop as soon as the frontmatter ends or we know
 * there's none.
 */
export async function readStart(
  path: string,
  fs: PageHeadFileSystem,
  { withText = false }: { withText?: boolean } = {},
): Promise<{ text: string; complete: boolean }> {
  if (!fs.readByteChunks) {
    const text = await fs.readText(path);
    return { text: text.slice(0, HEAD_LIMIT_BYTES), complete: text.length <= HEAD_LIMIT_BYTES };
  }
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  // Leaving the loop early closes the stream.
  for await (const chunk of fs.readByteChunks(path)) {
    const room = HEAD_LIMIT_BYTES - bytes;
    text += decoder.decode(chunk.subarray(0, room), { stream: true });
    bytes += Math.min(chunk.length, room);
    if (chunk.length > room) return { text, complete: false };
    if (withText) continue;
    const noFrontmatter = text.length >= 3 && !text.startsWith("---");
    if (noFrontmatter || CLOSING.test(text)) return { text, complete: false };
  }
  return { text: text + decoder.decode(), complete: true };
}

/** `complete` means that `text` is the whole file, not just its start. */
export function headFrom(text: string, complete: boolean): PageHead {
  const none = { id: null, role: null, title: null, collectionLayout: null };
  if (!OPENING.test(text)) return { ...none, issue: null };
  const closing = CLOSING.exec(text);
  if (!closing && !complete) {
    return {
      ...none,
      issue: invalidPageMetadataMessage("its frontmatter doesn't end within the first 64 KiB"),
    };
  }
  // Without a closing line the whole file is short enough to read as it is.
  const head = closing ? text.slice(0, closing.index + closing[0].length) : text;
  let frontmatter: ReturnType<typeof parseFrontmatter>;
  try {
    frontmatter = parseFrontmatter(head);
  } catch (error) {
    return { ...none, issue: invalidPageMetadataMessage(error) };
  }
  const { data } = frontmatter;
  // The title sits beside the `nido:` block, so an invalid block leaves it readable.
  const title = savedTitle(data, head);
  const collection = readCollection(frontmatter);
  const collectionLayout = collection && (collection.views[0]?.layout ?? "table");
  try {
    const metadata = nidoMetadataFrom(data);
    const { id = null, role = null } = metadata ?? {};
    return { id, role, title, issue: null, collectionLayout };
  } catch (error) {
    return {
      id: null,
      role: null,
      title,
      issue: invalidPageMetadataMessage(error),
      collectionLayout,
    };
  }
}

/**
 * Reads at most 64 KiB and never throws on invalid metadata. A cached head is reused only if the
 * stamp matches and was at least 2s old when read, because a newer stamp can hide a same-size
 * edit. Without `mtimeMs` the stamp is never trusted.
 */
export async function readPageHead(
  path: string,
  details: Pick<FileSystemDetails, "size" | "mtimeNs" | "mtimeMs">,
  fs: PageHeadFileSystem,
  cache?: PageHeadCache,
  now: () => number = Date.now,
): Promise<PageHead> {
  const revision = detailsRevision(details);
  const cached = cache?.get(path);
  if (cached?.trusted && cached.revision === revision) return cached.head;
  // Judged by when the read starts: a same-size write in the same tick may land while it runs.
  const readAt = now();
  const { text, complete } = await readStart(path, fs);
  const head = headFrom(text, complete);
  cache?.set(path, { revision, trusted: isStampTrusted(details.mtimeMs, readAt), head });
  return head;
}
