import { readFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { createNidoPageDocument } from "../../content/page-metadata.js";
import type { NestTopFolders } from "../../nests/nest-top-folders.js";
import { loadBuiltinTemplates } from "../../templates/loader.js";
import { readTemplatePageBody } from "../../templates/materialize.js";
import type { NidoTemplate } from "../../templates/types.js";
import type { BlueprintEntry, NestPurpose, PersonalWorkLayout } from "../types.js";
import type { ResolvedSetupSelection } from "./selection.js";

export function assertEntryWithinHome(homePath: string, relativePath: string): void {
  if (isAbsolute(relativePath)) {
    throw new Error(`Entry path must be relative, got absolute: "${relativePath}"`);
  }
  const resolved = resolve(homePath, relativePath);
  const rel = relative(homePath, resolved);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Entry path escapes home directory: "${relativePath}"`);
  }
}

export function resolveBlueprintEntries(options: {
  homePath: string;
  nest: {
    slug: string;
    displayName: string;
    purpose: NestPurpose;
    layout?: PersonalWorkLayout;
  };
  selection: ResolvedSetupSelection;
  projectIds?: Record<string, string>;
  templates?: NidoTemplate[];
  /** The Nest folder's `inbox/` and `archive/` as they already are on disk, such as `Archive`. */
  topFolders?: NestTopFolders["folders"];
}): BlueprintEntry[] {
  const { homePath, nest, selection } = options;
  const templates = options.templates ?? loadBuiltinTemplates();
  const entriesMap = new Map<string, BlueprintEntry>();

  function addEntry(entry: BlueprintEntry) {
    assertEntryWithinHome(homePath, entry.path);
    entriesMap.set(entry.path, entry);
  }

  // 1. Home-level root structure
  addEntry({
    kind: "file",
    path: "AGENTS.md",
    content:
      "# Nido Home\n\nUser-owned context layer connecting humans, AI agents, applications, and services.\n",
    source: { kind: "generated", id: "home-agents" },
  });
  addEntry({ kind: "directory", path: ".nido" });
  addEntry({ kind: "directory", path: "nests" });
  addEntry({ kind: "directory", path: `nests/${nest.slug}` });

  // 2. Select and resolve Nest template
  const nestSubtype =
    nest.purpose === "personal-work"
      ? nest.layout === "grouped"
        ? "personal-work-grouped"
        : "personal-work-shared"
      : nest.purpose;

  const nestTemplate = templates.find(
    (t) => t.frontmatter.type === "nest" && t.frontmatter.subtype === nestSubtype,
  );
  if (!nestTemplate) {
    throw new Error(`Missing built-in Nest template: ${nestSubtype}`);
  }

  const nestPrefix = `nests/${nest.slug}`;

  for (const item of nestTemplate.frontmatter.structure ?? []) {
    const relPath = `${nestPrefix}/${item.path}`;

    // An existing `Archive/` is the Nest's archive, whatever its capitals, as `nido nest adopt` reads
    // it: setup doesn't make a second one beside it.
    if (item.path === "inbox" || item.path === "archive") {
      const name = options.topFolders?.[item.path] ?? item.path;
      addEntry({ kind: "directory", path: `${nestPrefix}/${name}` });
      continue;
    }

    // Check module inclusion rules
    if (item.path.startsWith(".nido")) {
      addEntry({ kind: "directory", path: relPath });
      continue;
    }

    if (selection.modules.kind === "nest") {
      if (item.path === "projects" && selection.modules.projects) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "areas" && selection.modules.areas) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "resources" && selection.modules.resources) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "journal" && selection.modules.journal) {
        addEntry({ kind: "directory", path: relPath });
      }
    } else {
      // Grouped layout
      if (
        item.path === "personal" ||
        item.path === "personal/archive" ||
        item.path === "work" ||
        item.path === "work/archive"
      ) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "personal/projects" && selection.modules.personal.projects) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "personal/areas" && selection.modules.personal.areas) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "personal/resources" && selection.modules.personal.resources) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "work/projects" && selection.modules.work.projects) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "work/areas" && selection.modules.work.areas) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "work/resources" && selection.modules.work.resources) {
        addEntry({ kind: "directory", path: relPath });
      } else if (item.path === "journal" && selection.modules.journal) {
        addEntry({ kind: "directory", path: relPath });
      }
    }
  }

  // 3. Nest Planning templates
  if (selection.planningTemplates.length > 0) {
    addEntry({ kind: "directory", path: `${nestPrefix}/planning` });

    for (const subtype of selection.planningTemplates) {
      const planTemplate = templates.find(
        (t) => t.frontmatter.type === "planning" && t.frontmatter.subtype === subtype,
      );
      if (!planTemplate) {
        throw new Error(`Missing built-in planning template: ${subtype}`);
      }

      for (const item of planTemplate.frontmatter.structure ?? []) {
        if (item.kind === "directory") {
          addEntry({
            kind: "directory",
            path: `${nestPrefix}/planning/${item.path}`,
          });
        }
      }

      for (const file of planTemplate.frontmatter.files ?? []) {
        const fullSource = resolve(planTemplate.templateDir, file.source);
        const content = readFileSync(fullSource, "utf-8");
        addEntry({
          kind: "file",
          path: `${nestPrefix}/planning/${file.path}`,
          content,
          source: { kind: "template", id: planTemplate.frontmatter.id },
        });
      }
    }
  }

  // 4. Example Project templates
  if (selection.exampleProjects.length > 0) {
    const projectBases: string[] =
      selection.modules.kind === "grouped"
        ? [
            ...(selection.modules.personal.projects ? ["personal/projects"] : []),
            ...(selection.modules.work.projects ? ["work/projects"] : []),
          ]
        : selection.modules.projects
          ? ["projects"]
          : [];

    for (const projectBase of projectBases) {
      for (const subtype of selection.exampleProjects) {
        const projTemplate = templates.find(
          (t) => t.frontmatter.type === "project" && t.frontmatter.subtype === subtype,
        );
        if (!projTemplate) {
          throw new Error(`Missing built-in Project template: ${subtype}`);
        }

        const projPrefix = `${nestPrefix}/${projectBase}/${subtype}`;
        const projectKey = `${projectBase}/${subtype}`;
        const projectId = options.projectIds?.[projectKey];
        if (!projectId) {
          throw new Error(`Missing Project UUID for setup blueprint: ${projectKey}`);
        }
        addEntry({ kind: "directory", path: projPrefix });

        for (const item of projTemplate.frontmatter.structure ?? []) {
          if (item.kind === "directory") {
            addEntry({
              kind: "directory",
              path: `${projPrefix}/${item.path}`,
            });
          }
        }

        for (const file of projTemplate.frontmatter.files ?? []) {
          // An example Project saves no title, so its title is made from its name.
          const content =
            file.path === "page.md"
              ? createNidoPageDocument(
                  projectId,
                  readTemplatePageBody(projTemplate, file.path) ?? "",
                  {
                    role: "project",
                    capabilities: projTemplate.frontmatter.capabilities,
                    tags: projTemplate.frontmatter.tags,
                    properties: projTemplate.frontmatter.properties,
                  },
                )
              : readFileSync(resolve(projTemplate.templateDir, file.source), "utf-8");
          addEntry({
            kind: "file",
            path: `${projPrefix}/${file.path}`,
            content,
            source: { kind: "template", id: projTemplate.frontmatter.id },
          });
        }
      }
    }
  }

  return Array.from(entriesMap.values());
}
