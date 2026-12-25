import type { NidoTemplateFrontmatter } from "./types.js";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { isValidUuidv7 } from "../utils/id.js";

/**
 * Validates that a path is relative, normalized, and does not contain traversal segments.
 */
export function validatePath(relPath: string): void {
  if (typeof relPath !== "string" || !relPath) {
    throw new Error("Path must be a non-empty string");
  }
  const portablePath = relPath.replace(/\\/g, "/");
  if (isAbsolute(relPath) || portablePath.startsWith("/") || /^[A-Za-z]:\//.test(portablePath)) {
    throw new Error(`Path must be relative, got absolute path: "${relPath}"`);
  }
  if (portablePath.split("/").includes("..")) {
    throw new Error(`Path must not contain traversal segments (".."): "${relPath}"`);
  }
}

/**
 * Zod schema wrapping canonical Nido relative path validation.
 */
export const SafeRelativePathSchema = z.string().superRefine((val, ctx) => {
  try {
    validatePath(val);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Invalid path";
    ctx.addIssue({
      code: "custom",
      message,
    });
  }
});

/**
 * Schema for structure entry.
 */
export const TemplateStructureItemSchema = z.object({
  path: SafeRelativePathSchema,
  kind: z.enum(["directory", "file"]),
});

/**
 * Schema for file mapping entry.
 */
export const TemplateFileItemSchema = z.object({
  path: SafeRelativePathSchema,
  source: SafeRelativePathSchema,
});

export const TemplateTargetSchema = z.object({
  kind: z.enum(["page", "container", "file"]),
});

/**
 * Base template frontmatter schema shared across all types.
 */
export const BaseTemplateFrontmatterSchema = z.object({
  schema: z.literal("nido.template.v2"),
  id: z.string().refine(isValidUuidv7, {
    message: "Must be a valid UUIDv7",
  }),
  name: z.string().min(1, "Template name cannot be empty"),
  type: z.enum(["nest", "project", "area", "resource", "planning"]),
  subtype: z.string().min(1, "Template subtype cannot be empty"),
  version: z.literal(2),
  status: z.enum(["builtin", "user", "community"]),
  target: TemplateTargetSchema,
  role: z.enum(["project", "area", "resource", "work-item"]).optional(),
  capabilities: z.array(z.string().min(1)).default([]),
  properties: z.record(z.string(), z.unknown()).default({}),
  tags: z.array(z.string().min(1)).default([]),
  presentation: z.record(z.string(), z.unknown()).default({}),
  structure: z.array(TemplateStructureItemSchema),
  files: z.array(TemplateFileItemSchema).default([]),
});

/**
 * Nest-specific template frontmatter schema.
 */
export const NestTemplateFrontmatterSchema = BaseTemplateFrontmatterSchema.extend({
  type: z.literal("nest"),
  target: z.object({ kind: z.literal("container") }),
  requiredModules: z.array(z.string().min(1)),
  defaultModules: z.array(z.string().min(1)),
  optionalModules: z.array(z.string().min(1)).optional(),
});

/**
 * Project-specific template frontmatter schema.
 */
export const ProjectTemplateFrontmatterSchema = BaseTemplateFrontmatterSchema.extend({
  type: z.literal("project"),
  subtype: z.enum(["software", "general", "research", "lightweight"]),
  target: z.object({ kind: z.literal("page") }),
  role: z.literal("project"),
});

/**
 * Planning-specific template frontmatter schema.
 */
export const PlanningTemplateFrontmatterSchema = BaseTemplateFrontmatterSchema.extend({
  type: z.literal("planning"),
  subtype: z.string().min(1),
  target: z.object({ kind: z.literal("container") }),
});

/**
 * Area-specific template frontmatter schema.
 */
export const AreaTemplateFrontmatterSchema = BaseTemplateFrontmatterSchema.extend({
  type: z.literal("area"),
  subtype: z.string().min(1),
  target: z.object({ kind: z.literal("page") }),
  role: z.literal("area"),
});

/**
 * Resource-specific template frontmatter schema.
 */
export const ResourceTemplateFrontmatterSchema = BaseTemplateFrontmatterSchema.extend({
  type: z.literal("resource"),
  subtype: z.string().min(1),
  target: z.object({ kind: z.literal("page") }),
  role: z.literal("resource"),
});

/**
 * Refinement ensuring no duplicate structure paths or duplicate file destination paths.
 */
function refineUniquePaths<
  T extends { structure?: Array<{ path: string }>; files?: Array<{ path: string }> },
>(data: T, ctx: z.RefinementCtx): void {
  if (data.structure) {
    const seenStructurePaths = new Set<string>();
    for (const item of data.structure) {
      if (seenStructurePaths.has(item.path)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate structure path "${item.path}"`,
        });
      }
      seenStructurePaths.add(item.path);
    }
  }

  if (data.files) {
    const seenFileDestinations = new Set<string>();
    for (const item of data.files) {
      if (seenFileDestinations.has(item.path)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate file destination path "${item.path}"`,
        });
      }
      seenFileDestinations.add(item.path);
    }
  }
}

/**
 * Discriminated union of all template frontmatter schemas, refined with path uniqueness checks.
 */
export const NidoTemplateFrontmatterSchema = z
  .discriminatedUnion("type", [
    NestTemplateFrontmatterSchema,
    ProjectTemplateFrontmatterSchema,
    PlanningTemplateFrontmatterSchema,
    AreaTemplateFrontmatterSchema,
    ResourceTemplateFrontmatterSchema,
  ])
  .superRefine(refineUniquePaths);

/**
 * Validates template frontmatter data against the authoritative NidoTemplateFrontmatterSchema.
 */
export function validateTemplateFrontmatter(data: unknown): NidoTemplateFrontmatter {
  return NidoTemplateFrontmatterSchema.parse(data);
}
