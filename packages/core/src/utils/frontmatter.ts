import matter from "@11ty/gray-matter";

/**
 * Pass options to disable gray-matter's cache. After a YAML error, a cached partial parse could
 * silently return empty data on retry.
 */
export function parseFrontmatter(text: string): matter.GrayMatterFile<string> {
  return matter(text, {});
}
