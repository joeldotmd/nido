import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { NidoTemplate } from "./types.js";
import { parseTemplateMarkdown } from "./parser.js";

/**
 * Loads a single template from a directory containing template.md.
 */
export function loadTemplateFromDir(templateDir: string): NidoTemplate {
  const templateMdPath = join(templateDir, "template.md");
  if (!existsSync(templateMdPath)) {
    throw new Error(`Template file not found at "${templateMdPath}"`);
  }

  const raw = readFileSync(templateMdPath, "utf-8");
  const { frontmatter, body } = parseTemplateMarkdown(raw);

  // Validate that all referenced files exist in files/
  if (frontmatter.files && frontmatter.files.length > 0) {
    for (const f of frontmatter.files) {
      const fullSource = resolve(templateDir, f.source);
      if (!existsSync(fullSource)) {
        throw new Error(
          `Template starter file "${f.source}" referenced by "${frontmatter.name}" does not exist at ${fullSource}`,
        );
      }
    }
  }

  return {
    frontmatter,
    body,
    templateDir,
  };
}

/**
 * Recursively discovers all templates under a directory.
 */
export function loadTemplatesFromRoot(rootDir: string): NidoTemplate[] {
  const templates: NidoTemplate[] = [];

  function search(currentDir: string) {
    if (!existsSync(currentDir)) return;
    const entries = readdirSync(currentDir);
    if (entries.includes("template.md")) {
      templates.push(loadTemplateFromDir(currentDir));
    }
    for (const entry of entries) {
      const full = join(currentDir, entry);
      if (statSync(full).isDirectory() && entry !== "files" && entry !== "assets") {
        search(full);
      }
    }
  }

  search(rootDir);
  return templates;
}

/**
 * Returns default builtin templates from core package.
 */
export function loadBuiltinTemplates(baseDir?: string): NidoTemplate[] {
  const templatesRoot = baseDir ?? dirname(fileURLToPath(import.meta.url));
  return loadTemplatesFromRoot(templatesRoot);
}

/**
 * Finds a template by its stable UUIDv7 id.
 */
export function getTemplateById(id: string, templates: NidoTemplate[]): NidoTemplate | undefined {
  return templates.find((t) => t.frontmatter.id === id);
}
