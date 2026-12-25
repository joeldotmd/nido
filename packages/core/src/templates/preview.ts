import type { NidoTemplate, PreviewResult } from "./types.js";

/**
 * Previews the paths that applying this template would create.
 */
export function previewTemplate(template: NidoTemplate): PreviewResult {
  const directories = new Set<string>();
  const fileEntries: Map<string, string | undefined> = new Map();

  for (const s of template.frontmatter.structure) {
    if (s.kind === "directory") {
      directories.add(s.path);
    } else {
      fileEntries.set(s.path, undefined);
    }
  }

  if (template.frontmatter.files) {
    for (const f of template.frontmatter.files) {
      fileEntries.set(f.path, f.source);
    }
  }

  const files = Array.from(fileEntries.entries()).map(([path, sourcePath]) => ({
    path,
    sourcePath,
  }));

  return {
    directories: Array.from(directories),
    files,
  };
}
