import { posix, sep } from "node:path";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { isGitPath } from "../filesystem/nest-exclusions.js";
import { resolvePathWithinRoot } from "../filesystem/path-safety.js";
import { inspectContent, type InspectContentOptions } from "./inspect.js";
import {
  NonDirectoryAncestorError,
  ProtectedContentPathError,
  resolveSafeContentMutationTarget,
  type ProtectedName,
} from "./mutation-safety.js";
import type { DiscoveryEntry } from "./types.js";

const PARENT_NOT_DIRECTORY = "Import destination parent is not a directory";

export type AdoptionConflictCode =
  | "source-not-found"
  | "source-unsafe"
  | "source-protected"
  | "source-symlink"
  | "source-invalid-reference"
  | "source-unsupported"
  | "target-unsafe"
  /** In `.nido` or a `.git`, where Nido never writes. */
  | "target-protected"
  | "target-exists"
  | "target-parent-missing"
  | "target-parent-not-directory";

export type AdoptionConflict = {
  code: AdoptionConflictCode;
  message: string;
  path: string;
  /** For `target-protected`: the `.nido` or `.git` in the target. */
  protectedName?: ProtectedName;
};

export type AdoptionPlannedChange =
  | {
      kind: "transfer-entry-required";
      sourcePath: string;
      targetPath: string;
    }
  | {
      kind: "transfer-tree-required";
      sourcePath: string;
      targetPath: string;
    };

export type ContentAdoptionPlan = {
  operation: "adopt-in-place" | "import";
  status: "ready" | "conflict";
  source: DiscoveryEntry | null;
  targetPath: string | null;
  changes: AdoptionPlannedChange[];
  conflicts: AdoptionConflict[];
  mutatesFilesystem: false;
  identityAction: "none";
};

export type AdoptionPlanOptions = {
  fs?: Pick<FileSystem, "stat" | "readText">;
  resolveReference?: InspectContentOptions["resolveReference"];
};

function basePlan(
  operation: ContentAdoptionPlan["operation"],
  source: DiscoveryEntry | null,
  targetPath: string | null,
  changes: AdoptionPlannedChange[] = [],
  conflicts: AdoptionConflict[] = [],
): ContentAdoptionPlan {
  return {
    operation,
    status: conflicts.length === 0 ? "ready" : "conflict",
    source,
    targetPath,
    changes,
    conflicts,
    mutatesFilesystem: false,
    identityAction: "none",
  };
}

function sourceConflict(entry: DiscoveryEntry): AdoptionConflict | null {
  if (entry.system) {
    return {
      code: "source-protected",
      message: "Protected Nido system content is not eligible for generic adoption/import planning",
      path: entry.path,
    };
  }
  if ("entryKind" in entry) {
    if (entry.entryKind === "symlink") {
      return {
        code: "source-symlink",
        message:
          "Filesystem symlinks require an explicit link policy and are not adopted implicitly",
        path: entry.path,
      };
    }
    if (entry.entryKind === "invalid-reference") {
      return {
        code: "source-invalid-reference",
        message: entry.error,
        path: entry.path,
      };
    }
    return {
      code: "source-unsupported",
      message: "Unsupported filesystem entries cannot be adopted/imported by this planner",
      path: entry.path,
    };
  }
  return null;
}

async function inspectSource(
  rootPath: string,
  inputPath: string,
  options: AdoptionPlanOptions,
): Promise<{ source: DiscoveryEntry | null; conflict: AdoptionConflict | null }> {
  try {
    const resolved = resolvePathWithinRoot(rootPath, inputPath);
    const source = await inspectContent(rootPath, inputPath, options);
    if (resolved.absolutePath.split(sep).includes(".nido")) {
      return {
        source,
        conflict: {
          code: "source-protected",
          message:
            "Protected Nido system content is not eligible for generic adoption/import planning",
          path: source.path,
        },
      };
    }
    return { source, conflict: sourceConflict(source) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code: AdoptionConflictCode = message.includes("does not exist")
      ? "source-not-found"
      : "source-unsafe";
    return {
      source: null,
      conflict: { code, message, path: inputPath },
    };
  }
}

export async function planContentAdoption(
  rootPath: string,
  inputPath: string,
  options: AdoptionPlanOptions = {},
): Promise<ContentAdoptionPlan> {
  const inspected = await inspectSource(rootPath, inputPath, options);
  return basePlan(
    "adopt-in-place",
    inspected.source,
    inspected.source?.path ?? null,
    [],
    inspected.conflict ? [inspected.conflict] : [],
  );
}

export async function planContentImport(
  sourceRootPath: string,
  sourcePath: string,
  targetRootPath: string,
  targetPath: string,
  options: AdoptionPlanOptions = {},
): Promise<ContentAdoptionPlan> {
  const fs = options.fs ?? nodeFileSystem;
  const inspected = await inspectSource(sourceRootPath, sourcePath, {
    fs,
    resolveReference: options.resolveReference,
  });
  if (!inspected.source || inspected.conflict) {
    return basePlan(
      "import",
      inspected.source,
      targetPath,
      [],
      inspected.conflict ? [inspected.conflict] : [],
    );
  }

  // Check the whole source path before the target, so an item in a `.git` is refused as itself and
  // not for its new name or place. Checking only from the Nest above the source would miss a
  // `.nido` folder made inside `.git`.
  const sourceAbsolute = resolvePathWithinRoot(sourceRootPath, sourcePath).absolutePath;
  if (isGitPath(sourceAbsolute.split(sep).join("/"))) {
    return basePlan(
      "import",
      inspected.source,
      targetPath,
      [],
      [
        {
          code: "source-protected",
          message:
            "Transfer source must be outside `.git`: Nido never moves or copies what's in it",
          path: inspected.source.path,
        },
      ],
    );
  }

  let target;
  try {
    target = await resolveSafeContentMutationTarget(fs, targetRootPath, targetPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return basePlan(
      "import",
      inspected.source,
      targetPath,
      [],
      [
        error instanceof ProtectedContentPathError
          ? {
              code: "target-protected",
              message,
              path: targetPath,
              protectedName: error.protectedName,
            }
          : error instanceof NonDirectoryAncestorError
            ? {
                code: "target-parent-not-directory",
                message: PARENT_NOT_DIRECTORY,
                path: error.ancestor,
              }
            : { code: "target-unsafe", message, path: targetPath },
      ],
    );
  }

  if (await fs.stat(target.absolutePath)) {
    return basePlan(
      "import",
      inspected.source,
      target.relativePath,
      [],
      [
        {
          code: "target-exists",
          message: "Import destination already exists; merge/overwrite policy is not implicit",
          path: target.relativePath,
        },
      ],
    );
  }

  const parentRelative = target.relativePath === "." ? "." : posix.dirname(target.relativePath);
  const parentAbsolute = resolvePathWithinRoot(targetRootPath, parentRelative).absolutePath;
  const parent = await fs.stat(parentAbsolute);
  if (!parent) {
    return basePlan(
      "import",
      inspected.source,
      target.relativePath,
      [],
      [
        {
          code: "target-parent-missing",
          message: "Import destination parent does not exist",
          path: parentRelative,
        },
      ],
    );
  }
  if (parent.kind !== "directory") {
    return basePlan(
      "import",
      inspected.source,
      target.relativePath,
      [],
      [
        {
          code: "target-parent-not-directory",
          message: PARENT_NOT_DIRECTORY,
          path: parentRelative,
        },
      ],
    );
  }

  const sourceResolved = resolvePathWithinRoot(sourceRootPath, sourcePath);
  const sourceStat = await fs.stat(sourceResolved.absolutePath);
  const kind =
    sourceStat?.kind === "directory" ? "transfer-tree-required" : "transfer-entry-required";
  const change: AdoptionPlannedChange = {
    kind,
    sourcePath: inspected.source.path,
    targetPath: target.relativePath,
  };

  return basePlan("import", inspected.source, target.relativePath, [change]);
}
