import matter from "@11ty/gray-matter";

/**
 * Pass options to disable gray-matter's cache. After a YAML error, a cached partial parse could
 * silently return empty data on retry. For an empty text, gray-matter leaves out `matter`, so it's
 * set here.
 */
export function parseFrontmatter(text: string): matter.GrayMatterFile<string> {
  const file = matter(text, {});
  file.matter ??= "";
  return file;
}

/**
 * gray-matter trims both ends of the YAML it writes. Put `data` between
 * two temporary list items so it keeps leading spaces and trailing blank
 * lines. Then remove the list and its indentation.
 */
export function frontmatterLines(
  data: Record<string, unknown>,
  options: { language: string; lineWidth: number; noRefs?: boolean; flowLevel?: number },
): string[] {
  const lines = matter.stringify("", { k: [0, data, 0] }, options).split("\n");
  return lines.slice(3, -4).map((line) => line.slice("  - ".length));
}

/**
 * Write the frontmatter first, then append the body. Passing the body to
 * gray-matter would let it read an opening `---` as more frontmatter.
 */
export function frontmatterDocument(data: Record<string, unknown>, body: string): string {
  // Allow four extra characters for the list indentation so text still wraps at 80.
  const lines = frontmatterLines(data, { language: "yaml", lineWidth: 84 });
  // The reader skips the line break before the closing `---`. Add the YAML
  // end marker `...` so the last value keeps all its trailing line breaks.
  if (lines.at(-1) === "") lines.push("...");
  return `---\n${lines.join("\n")}\n---\n${body}${body.endsWith("\n") ? "" : "\n"}`;
}
