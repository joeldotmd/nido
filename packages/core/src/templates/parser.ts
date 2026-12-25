import { parseFrontmatter } from "../utils/frontmatter.js";
import type { NidoTemplateFrontmatter } from "./types.js";
import { validateTemplateFrontmatter } from "./validation.js";

/**
 * Parses frontmatter and body from a template.md markdown string using gray-matter.
 */
export function parseTemplateMarkdown(rawContent: string): {
  frontmatter: NidoTemplateFrontmatter;
  body: string;
} {
  const parsed = parseFrontmatter(rawContent);
  if (!parsed.data || Object.keys(parsed.data).length === 0) {
    throw new Error("Invalid template format: Missing YAML frontmatter");
  }

  const frontmatter = validateTemplateFrontmatter(parsed.data);

  return {
    frontmatter,
    body: parsed.content.trim(),
  };
}
