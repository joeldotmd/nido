import { nestPath } from "./content-queries";

/**
 * `entry`, a trash entry's ID: the item is read from the trash, with `path` where it was. Send
 * `seen` so the API can follow moves. Paths inside a trash entry stay fixed.
 */
type FromEntry = { entry?: string | undefined; seen?: string | null };

const seenOf = ({ entry, seen }: FromEntry) => (entry === undefined && seen ? seen : false);

/** A file's bytes from the API, for `<img>`, `<video>` and the like; `download` saves it instead. */
export function rawUrl(
  nestId: string,
  path: string,
  { download = false, entry, seen }: FromEntry & { download?: boolean } = {},
) {
  return nestPath(nestId, "/raw", {
    path,
    download: download && "1",
    entry: entry ?? false,
    seen: seenOf({ entry, seen }),
  });
}

/** A folder, folder Page or Project as a zip download, the Nest's top included. */
export function archiveUrl(nestId: string, path: string, { seen }: { seen?: string | null } = {}) {
  return nestPath(nestId, "/archive", { path, seen: seen ?? false });
}

/** An audio file's cover image, when its details have one. */
export function audioCoverUrl(nestId: string, path: string, from: FromEntry = {}) {
  return nestPath(nestId, "/items/audio-cover", {
    path,
    entry: from.entry ?? false,
    seen: seenOf(from),
  });
}

/** An HTML file as a sealed page, for Preview mode's frame (`HtmlViewer`). */
export function sealedHtmlUrl(nestId: string, path: string, from: FromEntry = {}) {
  return nestPath(nestId, "/html-preview", {
    path,
    entry: from.entry ?? false,
    seen: seenOf(from),
  });
}
