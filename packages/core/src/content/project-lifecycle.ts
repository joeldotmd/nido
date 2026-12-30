import { basename, join, posix } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { loadBuiltinTemplates } from "../templates/loader.js";
import {
  materializeTemplateWithFileSystem,
  readTemplatePageBody,
} from "../templates/materialize.js";
import type { NidoTemplate, ProjectSubtype } from "../templates/types.js";
import { createId } from "../utils/id.js";
import { inspectContent } from "./inspect.js";
import { resolveSafeContentMutationTarget } from "./mutation-safety.js";
import {
  createPage,
  createTitledPage,
  materializePage,
  type PageCreationResult,
} from "./page-lifecycle.js";
import type { PageNaming } from "./page-names.js";
import { readNidoPageMetadata, updateNidoPageMetadata } from "./page-metadata.js";

type ProjectFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir" | "readdir" | "rename" | "remove"
> &
  Pick<Partial<FileSystem>, "writeTextExclusive" | "mkdirExclusive">;

export type ProjectLifecycleOptions = {
  fs?: ProjectFileSystem;
  idFactory?: () => string;
  templates?: NidoTemplate[];
  subtype?: ProjectSubtype;
  /**
   * By default, use the last path segment as the project title. For example, `projects/Garden Plan`
   * becomes `projects/garden-plan` with the title “Garden Plan”. Pass null to keep the original
   * path and derive the display title from the folder name.
   */
  title?: string | null;
  /** Settings for naming the project folder from its title. */
  naming?: PageNaming;
};

export type ProjectCreationResult = PageCreationResult & {
  subtype: ProjectSubtype;
};

export type ProjectPromotionResult = PageCreationResult & {
  reused: boolean;
};

function requireProjectTemplate(templates: NidoTemplate[], subtype: ProjectSubtype): NidoTemplate {
  const template = templates.find(
    (candidate) =>
      candidate.frontmatter.type === "project" && candidate.frontmatter.subtype === subtype,
  );
  if (!template) throw new Error(`Missing built-in Project template: ${subtype}`);
  return template;
}

function projectMetadata(template?: NidoTemplate) {
  if (!template || template.frontmatter.type !== "project") return { role: "project" as const };
  return {
    role: "project" as const,
    capabilities: template.frontmatter.capabilities,
    tags: template.frontmatter.tags,
    properties: template.frontmatter.properties,
  };
}

export async function createProject(
  rootPath: string,
  inputPath: string,
  options: ProjectLifecycleOptions = {},
): Promise<ProjectCreationResult> {
  const fs = options.fs ?? nodeFileSystem;
  const subtype = options.subtype ?? "general";
  const template = requireProjectTemplate(options.templates ?? loadBuiltinTemplates(), subtype);
  // The template's own title, such as "Project Name", stays with the template.
  const starterBody = readTemplatePageBody(template, "page.md") ?? "";
  const page = {
    fs,
    idFactory: options.idFactory,
    body: starterBody,
    metadata: projectMetadata(template),
  };
  const created =
    options.title === null
      ? await createPage(rootPath, inputPath, page)
      : await createTitledPage(
          rootPath,
          posix.dirname(inputPath),
          options.title ?? basename(inputPath),
          { ...page, naming: options.naming },
        );

  const resolved = await resolveSafeContentMutationTarget(fs, rootPath, created.page.path);
  await materializeTemplateWithFileSystem(template, resolved.absolutePath, {
    fs,
    skipPaths: ["page.md"],
  });

  return { ...created, subtype };
}

/** Require a single path component for the child project name. */
export function requireChildProjectName(childName: string): void {
  if (
    childName.length === 0 ||
    childName === "." ||
    childName === ".." ||
    childName === ".nido" ||
    childName.includes("/") ||
    childName.includes("\\")
  ) {
    throw new Error(`Invalid Project name: "${childName}"`);
  }
}

export async function createChildProject(
  rootPath: string,
  parentPath: string,
  childName: string,
  options: ProjectLifecycleOptions = {},
): Promise<ProjectCreationResult> {
  requireChildProjectName(childName);
  const parent = await resolveSafeContentMutationTarget(
    options.fs ?? nodeFileSystem,
    rootPath,
    parentPath,
  );
  if ((await (options.fs ?? nodeFileSystem).stat(parent.absolutePath))?.kind !== "directory") {
    throw new Error(`Project parent must be an existing directory: "${parentPath}"`);
  }
  const childPath =
    parent.relativePath === "." ? childName : posix.join(parent.relativePath, childName);
  return createProject(rootPath, childPath, options);
}

export async function promoteProjectRoot(
  rootPath: string,
  folderPath: string,
  options: Omit<ProjectLifecycleOptions, "subtype" | "templates"> = {},
): Promise<ProjectPromotionResult> {
  const fs = options.fs ?? nodeFileSystem;
  const resolved = await resolveSafeContentMutationTarget(fs, rootPath, folderPath);
  const folder = await fs.stat(resolved.absolutePath);
  if (folder?.kind !== "directory") {
    throw new Error(`Project conversion target must be an existing directory: "${folderPath}"`);
  }

  const pagePath = join(resolved.absolutePath, "page.md");
  const pageStat = await fs.stat(pagePath);
  if (pageStat) {
    if (pageStat.kind !== "file") {
      throw new Error(`Project page content is not a regular file: "${folderPath}"`);
    }
    const raw = await fs.readText(pagePath);
    const metadata = readNidoPageMetadata(raw);
    if (!metadata) {
      throw new Error(`Existing page.md is not a canonical Nido page: "${folderPath}"`);
    }
    if (metadata.role && metadata.role !== "project") {
      throw new Error(
        `Existing page already has role "${metadata.role}" and cannot be silently changed to Project: "${folderPath}"`,
      );
    }
    if (metadata.role !== "project") {
      await fs.writeText(pagePath, updateNidoPageMetadata(raw, { role: "project" }));
    }
    const page = await inspectContent(rootPath, resolved.relativePath, { fs });
    if (!("kind" in page) || page.kind !== "page") {
      throw new Error("Canonical Project did not normalize as a page");
    }
    return { id: metadata.id, page, reused: metadata.role === "project" };
  }

  const created = await materializePage(rootPath, resolved.relativePath, {
    fs,
    idFactory: options.idFactory ?? createId,
    metadata: { role: "project" },
  });
  return { ...created, reused: false };
}
