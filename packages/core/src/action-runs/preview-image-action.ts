import { z } from "zod";
import { readImage, type ImageRead } from "../content/image-read.js";
import type { ActionContext } from "./context.js";
import { actionFacts, defineAction } from "./define-action.js";

const imageFields = { path: z.string(), mediaType: z.string(), size: z.number() };

export const previewImageAction = defineAction(
  actionFacts("preview"),
  {
    input: z.strictObject({ path: z.string(), maxBytes: z.int().min(1) }),
    output: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("image"), ...imageFields, data: z.instanceof(Uint8Array) }),
      z.strictObject({ kind: z.literal("too-large"), ...imageFields }),
      z.strictObject({ kind: z.literal("not-image"), path: z.string() }),
    ]) satisfies z.ZodType<ImageRead>,
  },
  async ({ path, maxBytes }, { folder }: ActionContext) => readImage(folder, path, maxBytes),
);
