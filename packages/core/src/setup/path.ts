import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, parse, resolve } from "node:path";

/** Expands a leading `~` to the user's home folder. */
export function expandHome(input: string): string {
  if (input === "~") return homedir();
  if (input.startsWith("~/")) return join(homedir(), input.slice(2));
  return input;
}

export interface NormalizedHomeBasePath {
  basePath: string;
  homePath: string;
}

export function normalizeHomeBasePath(input: string, cwd = process.cwd()): NormalizedHomeBasePath {
  const expanded = expandHome(input.trim());
  const absolute = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
  // If the input path already ends in /nido, use its parent so we don't produce .../nido/nido
  const basePath = basename(absolute).toLowerCase() === "nido" ? dirname(absolute) : absolute;
  return { basePath, homePath: join(basePath, "nido") };
}

/**
 * For an existing Home's exact path: unlike `normalizeHomeBasePath`, it adds no `nido` folder.
 * Both normalize an absolute path the same way, so they give the same text for the same folder on
 * every system, Windows included.
 */
export function normalizeHomePath(input: string, cwd = process.cwd()): NormalizedHomeBasePath {
  const expanded = expandHome(input.trim());
  const absolute = normalize(isAbsolute(expanded) ? expanded : resolve(cwd, expanded));
  const { root } = parse(absolute);
  const homePath = absolute.length > root.length ? absolute.replace(/[\\/]+$/, "") : absolute;
  return { basePath: dirname(homePath), homePath };
}

export function slugifyNestName(displayName: string): string {
  return displayName
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
