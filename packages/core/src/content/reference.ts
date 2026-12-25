import { parseFrontmatter } from "../utils/frontmatter.js";
import { z } from "zod";
import { isValidUuidv7 } from "../utils/id.js";
import type { ReferenceTarget } from "./types.js";

const ReferenceTargetSchema = z.object({
  id: z.string().refine(isValidUuidv7, "Expected UUIDv7 target id"),
  path: z.string().min(1).optional(),
});

const ReferenceFileSchema = z.object({
  schema: z.literal("nido.reference.v1"),
  target: ReferenceTargetSchema,
  label: z.string().min(1).optional(),
});

export type ParsedReferenceFile = {
  referenceSchema: "nido.reference.v1";
  target: ReferenceTarget;
  label?: string;
};

export function parseReferenceFile(raw: string): ParsedReferenceFile {
  let data: unknown;
  try {
    data = parseFrontmatter(`---\n${raw}\n---\n`).data;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid .nido-ref YAML: ${message}`);
  }

  const result = ReferenceFileSchema.safeParse(data);
  if (!result.success) {
    throw new Error(`Invalid .nido-ref schema: ${result.error.message}`);
  }

  return {
    referenceSchema: result.data.schema,
    target: result.data.target,
    ...(result.data.label ? { label: result.data.label } : {}),
  };
}
