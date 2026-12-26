import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import type { NidoTemplate, MaterializeOptions, MaterializeResult } from "./types.js";
import { previewTemplate } from "./preview.js";
import { validatePath } from "./validation.js";

/**
 * Materializes template paths into the target directory.
 * Safely preserves existing user files unless overwrite is true.
 */
export function materializeTemplate(
  template: NidoTemplate,
  targetDir: string,
  options: MaterializeOptions = {},
): MaterializeResult {
  const { overwrite = false, skipPaths = [] } = options;
  const skipped = new Set(skipPaths);
  const preview = previewTemplate(template);

  const createdDirectories: string[] = [];
  const createdFiles: string[] = [];
  const skippedFiles: string[] = [];

  // Create directories
  for (const relDir of preview.directories) {
    validatePath(relDir);
    const destDir = resolve(targetDir, relDir);
    if (!existsSync(destDir)) {
      mkdirSync(destDir, { recursive: true });
      createdDirectories.push(relDir);
    }
  }

  // Create files
  for (const fileItem of preview.files) {
    if (skipped.has(fileItem.path)) continue;
    validatePath(fileItem.path);
    const destFile = resolve(targetDir, fileItem.path);
    const parentDir = dirname(destFile);
    if (!existsSync(parentDir)) {
      mkdirSync(parentDir, { recursive: true });
      createdDirectories.push(dirname(fileItem.path));
    }

    if (existsSync(destFile) && !overwrite) {
      skippedFiles.push(fileItem.path);
      continue;
    }

    if (fileItem.sourcePath) {
      const sourceFull = resolve(template.templateDir, fileItem.sourcePath);
      copyFileSync(sourceFull, destFile);
    } else {
      writeFileSync(destFile, "", "utf-8");
    }
    createdFiles.push(fileItem.path);
  }

  return {
    createdDirectories,
    createdFiles,
    skippedFiles,
  };
}

export function readTemplateFileContent(template: NidoTemplate, path: string): string | null {
  const item = template.frontmatter.files.find((file) => file.path === path);
  if (!item) return null;
  return readFileSync(resolve(template.templateDir, item.source), "utf8");
}

/**
 * A template's starter Page text without its frontmatter, whose `title:` is the template's own,
 * such as "Project Name". A Page made from it gets its own head. Null when the template has no
 * such file.
 */
export function readTemplatePageBody(template: NidoTemplate, path: string): string | null {
  const content = readTemplateFileContent(template, path);
  if (content === null) return null;
  return parseFrontmatter(content).content.replace(/^(?:\r?\n)+/u, "");
}

export async function materializeTemplateWithFileSystem(
  template: NidoTemplate,
  targetDir: string,
  options: MaterializeOptions = {},
): Promise<MaterializeResult> {
  const fs = options.fs ?? nodeFileSystem;
  const overwrite = options.overwrite ?? false;
  const skipped = new Set(options.skipPaths ?? []);
  const preview = previewTemplate(template);
  const createdDirectories: string[] = [];
  const createdFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const relDir of preview.directories) {
    validatePath(relDir);
    const destDir = resolve(targetDir, relDir);
    const existing = await fs.stat(destDir);
    if (!existing) {
      await fs.mkdir(destDir);
      createdDirectories.push(relDir);
    } else if (existing.kind !== "directory") {
      throw new Error(`Template directory path collides with non-directory: "${relDir}"`);
    }
  }

  for (const fileItem of preview.files) {
    if (skipped.has(fileItem.path)) continue;
    validatePath(fileItem.path);
    const destFile = resolve(targetDir, fileItem.path);
    const parentDir = dirname(destFile);
    if (!(await fs.stat(parentDir))) {
      await fs.mkdir(parentDir);
      createdDirectories.push(dirname(fileItem.path));
    }

    const existing = await fs.stat(destFile);
    if (existing && !overwrite) {
      skippedFiles.push(fileItem.path);
      continue;
    }
    if (existing && existing.kind !== "file") {
      throw new Error(`Template file path collides with non-file: "${fileItem.path}"`);
    }

    const content = fileItem.sourcePath
      ? readFileSync(resolve(template.templateDir, fileItem.sourcePath), "utf8")
      : "";
    if (!existing && fs.writeTextExclusive) {
      await fs.writeTextExclusive(destFile, content);
    } else {
      await fs.writeText(destFile, content);
    }
    createdFiles.push(fileItem.path);
  }

  return { createdDirectories, createdFiles, skippedFiles };
}
