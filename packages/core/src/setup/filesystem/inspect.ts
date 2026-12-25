import { dirname, join, resolve } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { HomeMetadataSchema, type HomeMetadata } from "../execution/metadata.js";

export type HomeTargetStatus =
  "missing" | "empty" | "valid-nido" | "partial-nido" | "non-nido" | "conflict";

export interface HomeTargetFacts {
  homePath: string;
  status: HomeTargetStatus;
  writable: boolean;
  parentGitPath?: string;
  pathType?: "directory" | "file" | "symlink" | "other" | "missing";
  existingHomeMarker?: HomeMetadata | Record<string, unknown>;
  homeMarkerState?: "missing" | "valid" | "invalid";
}

export async function inspectHomeTarget(
  fs: FileSystem,
  homePath: string,
): Promise<HomeTargetFacts> {
  const normHome = resolve(homePath);

  // 1. Stat the target path
  const targetStat = await fs.stat(normHome);

  // 2. Writability rule:
  // For an existing Home, call isWritable(homePath).
  // For a missing Home, walk upward to the nearest existing parent and call isWritable(parent).
  let writable = false;
  if (targetStat) {
    writable = await fs.isWritable(normHome);
  } else {
    let current = dirname(normHome);
    while (true) {
      const parentStat = await fs.stat(current);
      if (parentStat) {
        writable = await fs.isWritable(current);
        break;
      }
      const nextParent = dirname(current);
      if (nextParent === current) {
        break;
      }
      current = nextParent;
    }
  }

  // 3. Parent-Git warning rule:
  // Starting from dirname(homePath), walk ancestors to filesystem root and call stat(join(current, ".git")).
  // The first existing .git file/directory yields the parentGitPath.
  let parentGitPath: string | undefined;
  let currentAncestor = dirname(normHome);
  while (true) {
    const gitStat = await fs.stat(join(currentAncestor, ".git"));
    if (gitStat) {
      parentGitPath = currentAncestor;
      break;
    }
    const nextAncestor = dirname(currentAncestor);
    if (nextAncestor === currentAncestor) {
      break;
    }
    currentAncestor = nextAncestor;
  }

  // 4. Classify target status
  if (!targetStat) {
    return {
      homePath: normHome,
      status: "missing",
      writable,
      parentGitPath,
      pathType: "missing",
    };
  }

  if (targetStat.kind !== "directory") {
    return {
      homePath: normHome,
      status: "conflict",
      writable,
      parentGitPath,
      pathType: targetStat.kind,
    };
  }

  // Target is a directory: inspect its contents
  const entries = await fs.readdir(normHome);
  if (entries.length === 0) {
    return {
      homePath: normHome,
      status: "empty",
      writable,
      parentGitPath,
      pathType: "directory",
    };
  }

  // Check if .nido exists
  const dotNidoStat = await fs.stat(join(normHome, ".nido"));
  if (dotNidoStat && dotNidoStat.kind === "directory") {
    // Check for home.json marker
    const homeJsonStat = await fs.stat(join(normHome, ".nido", "home.json"));
    if (homeJsonStat) {
      if (homeJsonStat.kind === "file") {
        try {
          const text = await fs.readText(join(normHome, ".nido", "home.json"));
          const parsed: unknown = JSON.parse(text);
          const result = HomeMetadataSchema.safeParse(parsed);
          if (result.success) {
            return {
              homePath: normHome,
              status: "valid-nido",
              writable,
              parentGitPath,
              pathType: "directory",
              existingHomeMarker: result.data,
              homeMarkerState: "valid",
            };
          }
        } catch {
          // invalid JSON marker
        }
      }
      return {
        homePath: normHome,
        status: "partial-nido",
        writable,
        parentGitPath,
        pathType: "directory",
        homeMarkerState: "invalid",
      };
    }
    return {
      homePath: normHome,
      status: "partial-nido",
      writable,
      parentGitPath,
      pathType: "directory",
      homeMarkerState: "missing",
    };
  }

  return {
    homePath: normHome,
    status: "non-nido",
    writable,
    parentGitPath,
    pathType: "directory",
  };
}
