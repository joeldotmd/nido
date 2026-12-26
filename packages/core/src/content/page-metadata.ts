import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
import matter from "@11ty/gray-matter";
import { z } from "zod";
import { isValidUuidv7 } from "../utils/id.js";

export const NidoPageRoleSchema = z.enum(["project", "area", "resource", "work-item"]);

export const NidoPageMetadataSchema = z
  .object({
    schema: z.literal("nido.page.v1"),
    id: z.string().refine(isValidUuidv7, "Expected UUIDv7 page id"),
    role: NidoPageRoleSchema.optional(),
    capabilities: z.array(z.string().min(1)).optional(),
    tags: z.array(z.string().min(1)).optional(),
    properties: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export type NidoPageMetadata = z.infer<typeof NidoPageMetadataSchema>;
export type NidoPageRole = z.infer<typeof NidoPageRoleSchema>;

export type NidoPageMetadataInput = Omit<NidoPageMetadata, "schema" | "id">;

/** A new Page's file: its `nido:` block, with `title` beside it when given, then `body`. */
export function createNidoPageDocument(
  id: string,
  body = "",
  metadata: NidoPageMetadataInput = {},
  title?: string,
): string {
  const nido = NidoPageMetadataSchema.parse({
    schema: "nido.page.v1",
    id,
    ...metadata,
  });
  return matter.stringify(body, title === undefined ? { nido } : { title, nido });
}

/**
 * The `nido:` metadata in a Page's parsed frontmatter data, or null without a `nido:` block.
 * Throws for a `nido:` block that isn't valid.
 */
export function nidoMetadataFrom(data: unknown): NidoPageMetadata | null {
  // Frontmatter that is a single value, not fields, has no `nido:` block.
  if (typeof data !== "object" || data === null || !("nido" in data)) return null;
  return NidoPageMetadataSchema.parse(data.nido);
}

export function readNidoPageMetadata(raw: string): NidoPageMetadata | null {
  return nidoMetadataFrom(parseFrontmatter(raw).data);
}

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });
const roleList = new Intl.ListFormat("en", { type: "disjunction" }).format(
  NidoPageRoleSchema.options,
);

const FIELD_PROBLEMS: Record<string, string> = {
  id: "its ID isn't valid",
  schema: "its schema isn't `nido.page.v1`",
  role: `its role isn't ${roleList}`,
  capabilities: "its capabilities aren't a list of names",
  tags: "its tags aren't a list of names",
  properties: "its properties aren't a list of fields",
};

/** Whether `error` is js-yaml's, which gray-matter throws for frontmatter it can't read. */
const isYamlError = (error: unknown): error is Error =>
  error instanceof Error && error.name === "YAMLException";

/** The 1-based line a YAML error points to, when it says. */
function yamlLine(error: Error): number | null {
  if (!("mark" in error)) return null;
  const { mark } = error;
  if (typeof mark !== "object" || mark === null || !("line" in mark)) return null;
  return typeof mark.line === "number" ? mark.line + 1 : null;
}

/**
 * Why a Page's metadata can't be read, in plain words that complete "Unable to read …'s
 * metadata: …", such as "its ID isn't valid". `error` is what reading it threw, or a reason
 * already in words.
 */
function pageMetadataProblem(error: unknown): string {
  if (typeof error === "string") return error;
  if (isYamlError(error)) {
    const line = yamlLine(error);
    return line === null
      ? "its frontmatter isn't valid YAML"
      : `its frontmatter isn't valid YAML (line ${line})`;
  }
  if (!(error instanceof z.ZodError)) {
    // A file error's own message names the absolute path, so it's worded from its code.
    if (fileErrorCode(error) !== undefined) return plainFileErrorReason(error);
    // Anything else: its own first line says what happened.
    const line = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    return line.trim().replace(/\.$/u, "") || "it couldn't be read";
  }
  const problems = [
    ...new Set(
      error.issues.map((issue) => {
        const [field] = issue.path;
        if (field === undefined) return "its `nido:` block isn't a list of fields";
        return FIELD_PROBLEMS[String(field)] ?? `its ${String(field)} isn't valid`;
      }),
    ),
  ];
  return listFormat.format(problems);
}

/**
 * The message for unreadable frontmatter or an invalid `nido:` block. Shown on the Page itself it
 * says "this Page"; given the Page's Nest path, it names the file in backticks.
 */
export function invalidPageMetadataMessage(error: unknown, pagePath?: string): string {
  const subject =
    pagePath === undefined ? "this Page's metadata" : `the metadata of \`${pagePath}\``;
  return `Unable to read ${subject}: ${pageMetadataProblem(error)}.`;
}

export function updateNidoPageMetadata(raw: string, patch: Partial<NidoPageMetadataInput>): string {
  const parsed = parseFrontmatter(raw);
  const current = nidoMetadataFrom(parsed.data);
  if (!current) throw new Error("Expected canonical Nido Page metadata");
  const nido = NidoPageMetadataSchema.parse({ ...current, ...patch });
  return matter.stringify(parsed.content, { ...parsed.data, nido });
}
