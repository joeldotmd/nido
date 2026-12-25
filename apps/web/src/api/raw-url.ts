import { nestPath } from "./content-queries";

/** `entry`, a trash entry's ID: the item is read from the trash, with `path` where it was. */
type FromEntry = { entry?: string | undefined };

/** A file's bytes from the API, for `<img>`, `<video>` and the like; `download` saves it instead. */
export function rawUrl(
  nestId: string,
  path: string,
  { download = false, entry }: FromEntry & { download?: boolean } = {},
) {
  return nestPath(nestId, "/raw", { path, download: download && "1", entry: entry ?? false });
}

/** A folder, folder Page or Project as a zip download, the Nest's top included. */
export function archiveUrl(nestId: string, path: string) {
  return nestPath(nestId, "/archive", { path });
}

/** An audio file's cover image, when its details have one. */
export function audioCoverUrl(nestId: string, path: string, { entry }: FromEntry = {}) {
  return nestPath(nestId, "/items/audio-cover", { path, entry: entry ?? false });
}

/** An HTML file as a sealed page, for Preview mode's frame (`HtmlViewer`). */
export function sealedHtmlUrl(nestId: string, path: string, { entry }: FromEntry = {}) {
  return nestPath(nestId, "/html-preview", { path, entry: entry ?? false });
}
