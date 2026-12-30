import { findItemByPath, findItemsByPath, listItems, type ItemSummary } from "@nido/core";
import { z } from "zod";
import { absolutePath, type Place } from "./place.js";

export const PageSchema = z.object({
  kind: z.enum(["page", "project"]),
  title: z.string(),
  id: z.string().optional(),
});
type Page = z.output<typeof PageSchema>;

export const PageWithChildrenSchema = PageSchema.extend({
  children: z.array(z.object({ title: z.string(), path: z.string() })),
});

/** Returns null for other items and omits missing page IDs. */
export function pageDetails({ kind, role, title, name, id }: ItemSummary): Page | null {
  if (kind !== "page") return null;
  const page: Page = { kind: role === "project" ? "project" : "page", title: title ?? name };
  if (id !== null) page.id = id;
  return page;
}

/** For a page folder, pass the path to its `page.md`. */
export async function pageAt(place: Place, path: string): Promise<Page | null> {
  if (!place.inNest || !path.toLowerCase().endsWith(".md")) return null;
  return pageDetails(await findItemByPath(place.folder, path));
}

/** Skips unreadable files and files that aren't pages. */
export async function pagesAt(place: Place, paths: readonly string[]): Promise<Map<string, Page>> {
  const pages = new Map<string, Page>();
  if (!place.inNest) return pages;
  const markdown = paths.filter((path) => path.toLowerCase().endsWith(".md"));
  // If we can't read the Nest's ID records, keep the matches without page details.
  const items = await findItemsByPath(place.folder, markdown).catch(() => []);
  for (const [path, item] of items) {
    const page = pageDetails(item);
    if (page) pages.set(path, page);
  }
  return pages;
}

export async function pageWithChildrenAt(
  place: Place,
  path: string,
): Promise<z.output<typeof PageWithChildrenSchema> | null> {
  if (!place.inNest || !path.toLowerCase().endsWith(".md")) return null;
  const summary = await findItemByPath(place.folder, path);
  const page = pageDetails(summary);
  if (!page) return null;
  if (!summary.canContain) return { ...page, children: [] };
  const { items } = await listItems(place.folder, summary.path);
  const children = items.flatMap((item) => {
    const child = pageDetails(item);
    return child ? [{ title: child.title, path: absolutePath(place, item.path) }] : [];
  });
  return { ...page, children };
}
