import { findItemByPath, listItems, type ItemSummary } from "@nido/core";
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

/** Null for anything but a page. A page without an ID doesn't get one. */
export function pageDetails({ kind, role, title, name, id }: ItemSummary): Page | null {
  if (kind !== "page") return null;
  const page: Page = { kind: role === "project" ? "project" : "page", title: title ?? name };
  if (id !== null) page.id = id;
  return page;
}

/** `path` is the file that was read, so a page folder's is its `page.md`. */
export async function pageAt(place: Place, path: string): Promise<Page | null> {
  if (!place.inNest || !path.toLowerCase().endsWith(".md")) return null;
  return pageDetails(await findItemByPath(place.folder, path));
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
