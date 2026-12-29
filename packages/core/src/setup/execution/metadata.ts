import { z } from "zod";
import { IconSourceSchema } from "../../settings/settings-keys.js";
import { isValidUuidv7 } from "../../utils/id.js";

export const UuidV7Schema = z.string().refine(isValidUuidv7, "Expected UUIDv7");

export const NestMetadataSchema = z.object({
  version: z.literal(1),
  id: UuidV7Schema,
  displayName: z.string(),
  purpose: z.enum(["personal", "work", "personal-work"]),
  layout: z.enum(["shared", "grouped"]).optional(),
  /** The Nest's own icon, in the icon override format. Nothing writes it yet. */
  icon: IconSourceSchema.optional(),
  /** Read with `parseVersionHistorySettings`. Unchecked here, so a wrong one can't break the Nest. */
  versionHistory: z.unknown().optional(),
});

export const HomeNestEntrySchema = z
  .object({
    id: UuidV7Schema,
    slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    path: z.string().min(1),
  })
  .refine((data) => data.path === `nests/${data.slug}`, {
    message: 'Nest path must match "nests/<slug>"',
  });

export const HomeMetadataSchema = z.object({
  version: z.literal(1),
  nests: z.array(HomeNestEntrySchema),
});

export type NestMetadata = z.infer<typeof NestMetadataSchema>;
export type HomeNestEntry = z.infer<typeof HomeNestEntrySchema>;
export type HomeMetadata = z.infer<typeof HomeMetadataSchema>;
