import { resolve } from "node:path";
import { normalizeHomeBasePath } from "./path.js";

export function normalizeVirtualPath(path: string): string {
  const normalized = path
    .replace(/\\/g, "/")
    .replace(/^[A-Za-z]:/, "")
    .replace(/\/+$/, "");
  return normalized || "/";
}

export function partialTargetFindingId(basePath = "/base"): string {
  return `partial-nido-target:${resolve(normalizeHomeBasePath(basePath).homePath)}`;
}
