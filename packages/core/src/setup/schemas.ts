import { isAbsolute } from "node:path";
import { z } from "zod";

const RelativePathSchema = z
  .string()
  .min(1)
  .refine(
    (p) =>
      !isAbsolute(p) &&
      !p.split(/[\\/]/).includes("..") &&
      !p.startsWith("/") &&
      !p.startsWith("\\"),
    { message: "Path must be a non-empty relative path without '..' traversal" },
  );

export const ModuleSelectionSchema = z.object({
  projects: z.boolean(),
  areas: z.boolean(),
  resources: z.boolean(),
});

export const SetupDraftSchema = z.object({
  homeBasePath: z.string(),
  homePath: z.string().optional(),
  nest: z.object({
    displayName: z.string(),
    purpose: z.enum(["personal", "work", "personal-work"]).optional(),
    layout: z.enum(["shared", "grouped"]).optional(),
  }),
  mode: z.enum(["minimal", "full", "customize"]).optional(),
  customization: z
    .object({
      nestModules: ModuleSelectionSchema.optional(),
      branchModules: z
        .object({
          personal: ModuleSelectionSchema,
          work: ModuleSelectionSchema,
        })
        .optional(),
      journal: z.boolean(),
      planningTemplates: z.array(
        z.enum(["todo", "agenda", "roadmap", "kanban", "milestones", "timeline"]),
      ),
      exampleProjects: z.array(z.enum(["software", "general", "research", "lightweight"])),
    })
    .optional(),
});

export const SetupResolutionOptionSchema = z.enum([
  "keep-existing",
  "replace-with-nido",
  "rename-existing",
]);

export const SetupFindingSchema = z.object({
  id: z.string(),
  code: z.enum([
    "parent-git-repository",
    "non-nido-target",
    "partial-nido-target",
    "existing-nido-home",
    "path-type-conflict",
    "file-content-mismatch",
    "target-not-writable",
    "unsafe-symlink",
    "invalid-transaction",
    "invalid-blueprint",
    "invalid-identity-metadata",
    "not-home-owner",
    "invalid-nest-folder",
  ]),
  severity: z.enum(["warning", "conflict"]),
  message: z.string(),
  path: z.string().optional(),
  resolutions: z.array(SetupResolutionOptionSchema).optional(),
});

export const BlueprintEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("directory"), path: RelativePathSchema }),
  z.object({
    kind: z.literal("file"),
    path: RelativePathSchema,
    content: z.string(),
    source: z
      .object({
        kind: z.enum(["template", "generated"]),
        id: z.string(),
      })
      .optional(),
  }),
]);

const ModuleSelectionResolvedSchema = z.object({
  projects: z.boolean(),
  areas: z.boolean(),
  resources: z.boolean(),
});

export const SetupBlueprintSchema = z.object({
  home: z.object({ basePath: z.string(), path: z.string() }),
  nest: z.object({
    displayName: z.string(),
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Invalid nest slug"),
    path: z.string(),
    purpose: z.enum(["personal", "work", "personal-work"]),
    layout: z.enum(["shared", "grouped"]).optional(),
  }),
  mode: z.enum(["minimal", "full", "customize"]),
  selection: z.object({
    modules: z.union([
      z.object({
        kind: z.literal("nest"),
        projects: z.boolean(),
        areas: z.boolean(),
        resources: z.boolean(),
        journal: z.boolean(),
      }),
      z.object({
        kind: z.literal("grouped"),
        personal: ModuleSelectionResolvedSchema,
        work: ModuleSelectionResolvedSchema,
        journal: z.boolean(),
      }),
    ]),
    planningTemplates: z.array(
      z.enum(["todo", "agenda", "roadmap", "kanban", "milestones", "timeline"]),
    ),
    exampleProjects: z.array(z.enum(["software", "general", "research", "lightweight"])),
  }),
  entries: z.array(BlueprintEntrySchema),
  findings: z.array(SetupFindingSchema),
});

export const SetupApprovalSchema = z.object({
  confirmed: z.literal(true),
  acknowledgedFindings: z.array(z.string()),
  resolutions: z.record(z.string(), SetupResolutionOptionSchema).optional(),
});
