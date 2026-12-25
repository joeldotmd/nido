import { createHash } from "node:crypto";

/** The revision of a file with this text: the SHA-256 of its bytes, BOM included. */
export function textRevision(text: string, bom: boolean): string {
  return createHash("sha256")
    .update((bom ? "﻿" : "") + text, "utf8")
    .digest("hex");
}
