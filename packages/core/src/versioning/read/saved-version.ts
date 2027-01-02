/** One line of a lookup file: what one version says about itself, and which files it changed. */
import { z } from "zod";

const GitIdSchema = z.string().regex(/^[0-9a-f]{40}$/);
// Checked when it was read from Git. Checking it in each line again takes noticeably longer.
const ItemIdSchema = z.string().min(1);

const SavedFileSchema = z.object({
  /** The Nest path. */
  path: z.string().min(1),
  what: z.enum(["added", "changed", "deleted"]),
  /** Where Git keeps the content. For a deleted file, the content it had. */
  object: GitIdSchema,
  /** In bytes. */
  size: z.number().int().min(0),
  /** A symbolic link. Its content is the path it points to. */
  link: z.literal(true).optional(),
  /** The item's ID, if it has one. For a deleted file, the ID it had. */
  id: ItemIdSchema.optional(),
  /** Where the file was before. It's certain by the item's ID or by exactly equal content. */
  from: z.string().min(1).optional(),
  /** Git only guessed `from`, because the contents are alike. */
  guessed: z.literal(true).optional(),
  /** The rule that left the file out. It wasn't deleted from the Nest. */
  left: z.string().optional(),
  /** What an ID record under `.nido/content/` says, and which path it gave before. */
  record: z
    .object({ id: ItemIdSchema, path: z.string().min(1), from: z.string().optional() })
    .optional(),
});

export const SavedVersionSchema = z.object({
  v: z.literal(1),
  /** The version's Git ID. */
  id: GitIdSchema,
  /** The versions before it. A version that joins two histories has two. */
  parents: z.array(GitIdSchema),
  time: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
  name: z.string(),
  reason: z.string().optional(),
  /** The same for the main and the device-only version of one save. */
  save: z.string().optional(),
  device: z.string().optional(),
  deviceName: z.string().optional(),
  client: z.string().optional(),
  note: z.string().optional(),
  changes: z
    .array(
      z.object({
        id: z.string(),
        outcome: z.string(),
        action: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
      }),
    )
    .optional(),
  /** How many files moved to the device-only history. The main history doesn't name them. */
  movedToDeviceOnly: z.number().int().min(0).optional(),
  /** Nido didn't write this version. */
  imported: z.literal(true).optional(),
  files: z.array(SavedFileSchema),
});

export type SavedFile = z.infer<typeof SavedFileSchema>;
export type SavedVersion = z.infer<typeof SavedVersionSchema>;

export const lookupLine = (version: SavedVersion) => `${JSON.stringify(version)}\n`;

function parseLine(line: string): SavedVersion | null {
  try {
    return SavedVersionSchema.safeParse(JSON.parse(line)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * The versions of a lookup file, the oldest first. Null when a line can't be used. What follows the
 * last line break is left out: it's still being written, or a crash cut it short.
 */
export function parseLookup(text: string): SavedVersion[] | null {
  const lines = text.split("\n").slice(0, -1);
  const known = new Set<string>();
  const versions: SavedVersion[] = [];
  for (const line of lines) {
    const version = parseLine(line);
    // Each version comes after the ones before it, so a missing line shows.
    if (!version || !version.parents.every((parent) => known.has(parent))) return null;
    known.add(version.id);
    versions.push(version);
  }
  return versions;
}
