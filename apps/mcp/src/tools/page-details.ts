import { findItemByPath, listItems, type ItemSummary } from "@nido/core";
import { z } from "zod";
import { absolutePath, type Place } from "./place.js";

export const PageSchema = z.object({
  kind: z.enum(["page", "project"]),
  title: z.string(),
  id: z.string().optional(),
});
type Page = z.output<typeof PageSchema>;

const MAX_CHILDREN = 100;

export const PageWithChildrenSchema = PageSchema.extend({
  children: z.array(z.object({ title: z.string(), path: z.string() })).optional(),
  childrenTruncated: z.boolean().optional(),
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

/** Reads child pages only at line 1 to avoid reopening them for each part of a page. */
export async function pageWithChildrenAt(
  place: Place,
  path: string,
  startLine = 1,
): Promise<z.output<typeof PageWithChildrenSchema> | null> {
  if (!place.inNest || !path.toLowerCase().endsWith(".md")) return null;
  const summary = await findItemByPath(place.folder, path);
  const page = pageDetails(summary);
  if (!page || startLine > 1) return page;
  if (!summary.canContain) return { ...page, children: [] };
  const { items } = await listItems(place.folder, summary.path);
  const children = items.flatMap((item) => {
    const child = pageDetails(item);
    return child ? [{ title: child.title, path: absolutePath(place, item.path) }] : [];
  });
  if (children.length <= MAX_CHILDREN) return { ...page, children };
  return { ...page, children: children.slice(0, MAX_CHILDREN), childrenTruncated: true };
}
