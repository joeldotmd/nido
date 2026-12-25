import type { z } from "zod";
import type { FileSystem } from "../filesystem/filesystem.js";
import type {
  TemplateStructureItemSchema,
  TemplateFileItemSchema,
  TemplateTargetSchema,
  BaseTemplateFrontmatterSchema,
  NestTemplateFrontmatterSchema,
  ProjectTemplateFrontmatterSchema,
  PlanningTemplateFrontmatterSchema,
  AreaTemplateFrontmatterSchema,
  ResourceTemplateFrontmatterSchema,
  NidoTemplateFrontmatterSchema,
} from "./validation.js";

export type TemplateType = "nest" | "project" | "area" | "resource" | "planning";
export type TemplateStatus = "builtin" | "user" | "community";
export type ProjectSubtype = "software" | "general" | "research" | "lightweight";

export type TemplateStructureItem = z.infer<typeof TemplateStructureItemSchema>;
export type TemplateFileItem = z.infer<typeof TemplateFileItemSchema>;
export type TemplateTarget = z.infer<typeof TemplateTargetSchema>;
export type BaseTemplateFrontmatter = z.infer<typeof BaseTemplateFrontmatterSchema>;
export type NestTemplateFrontmatter = z.infer<typeof NestTemplateFrontmatterSchema>;
export type ProjectTemplateFrontmatter = z.infer<typeof ProjectTemplateFrontmatterSchema>;
export type PlanningTemplateFrontmatter = z.infer<typeof PlanningTemplateFrontmatterSchema>;
export type AreaTemplateFrontmatter = z.infer<typeof AreaTemplateFrontmatterSchema>;
export type ResourceTemplateFrontmatter = z.infer<typeof ResourceTemplateFrontmatterSchema>;
export type NidoTemplateFrontmatter = z.infer<typeof NidoTemplateFrontmatterSchema>;

export interface NidoTemplate {
  frontmatter: NidoTemplateFrontmatter;
  body: string;
  templateDir: string;
}

export interface PreviewResult {
  directories: string[];
  files: Array<{
    path: string;
    sourcePath?: string;
  }>;
}

export interface MaterializeOptions {
  overwrite?: boolean;
  skipPaths?: string[];
  fs?: Pick<FileSystem, "stat" | "mkdir" | "writeText"> &
    Pick<Partial<FileSystem>, "writeTextExclusive">;
}

export interface MaterializeResult {
  createdDirectories: string[];
  createdFiles: string[];
  skippedFiles: string[];
}
