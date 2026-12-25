import { dirname, join, relative } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import {
  adoptNest,
  NestChangeError,
  checkHomeOwner,
  type NestChangeFileSystem,
} from "../../nests/home-nests.js";
import { readHomeNestList } from "../../nests/registry.js";
import { fileErrorCode } from "../../filesystem/file-errors.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { inspectHomeTarget } from "../filesystem/inspect.js";
import { normalizeHomeBasePath, normalizeHomePath } from "../path.js";
import { assertEntryWithinHome } from "../blueprint/entries.js";
import { assertSafeHomePath, recoveryPathErrorToFinding } from "../filesystem/path-safety.js";
import { inspectBlueprintEntries } from "../filesystem/compare.js";
import { HomeMetadataSchema, type HomeMetadata } from "./metadata.js";
import {
  getProjectBasePath,
  getProjectBasePaths,
  inspectNestRecoveryMetadata,
  inspectProjectRecoveryMetadata,
} from "./recovery-inspection.js";
import {
  getNextBackupPath,
  loadSetupTransaction,
  removeSetupTransaction,
  saveSetupTransaction,
  transactionFitsHome,
  waitingTransactionMessage,
  type SetupTransaction,
} from "./recovery.js";
import { createId } from "../../utils/id.js";
import type {
  ExecuteSetupBlueprintResult,
  SetupApproval,
  SetupBackupResult,
  SetupBlueprint,
  SetupFinding,
  SetupObjectResult,
} from "../types.js";

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requireHomeMetadata(value: unknown): HomeMetadata {
  const result = HomeMetadataSchema.safeParse(value);
  if (!result.success) {
    throw new Error("Expected validated Home metadata from target inspection");
  }
  return result.data;
}

type ResolvedProjectIdentity = SetupObjectResult;

export type SetupFileSystem = FileSystem & NestChangeFileSystem;

export async function executeSetupBlueprint(
  blueprint: SetupBlueprint,
  approval: SetupApproval,
  options?: {
    fs?: SetupFileSystem;
    idFactory?: () => string;
    /** The account running setup; defaults to this process's. Null where there's none (Windows). */
    callerId?: number | null;
    platform?: NodeJS.Platform;
  },
): Promise<ExecuteSetupBlueprintResult> {
  const fs = options?.fs ?? nodeFileSystem;
  const callerId =
    options?.callerId === undefined ? (process.getuid?.() ?? null) : options.callerId;
  const homePath = blueprint.home.path;

  // Lock execution back inside the reviewed Home.
  try {
    // New Homes use `nido`. Existing Homes can have any name directly under `basePath`.
    const norm = normalizeHomeBasePath(blueprint.home.basePath);
    const existing = normalizeHomePath(blueprint.home.path);
    if (
      norm.homePath !== blueprint.home.path &&
      existing.basePath !== normalizeHomePath(blueprint.home.basePath).homePath
    ) {
      throw new Error(
        `Blueprint home path "${blueprint.home.path}" isn't inside its base path "${blueprint.home.basePath}"`,
      );
    }
    const expectedNestPath = join(homePath, "nests", blueprint.nest.slug);
    if (blueprint.nest.path !== expectedNestPath) {
      throw new Error(
        `Blueprint nest path "${blueprint.nest.path}" does not match expected "${expectedNestPath}"`,
      );
    }
    assertEntryWithinHome(homePath, "nests/" + blueprint.nest.slug);
    for (const entry of blueprint.entries) {
      assertEntryWithinHome(homePath, entry.path);
    }

    // Check every target's path for symlinks and non-folders before the transaction is read.
    await assertSafeHomePath(fs, homePath, "nests/" + blueprint.nest.slug);
    for (const entry of blueprint.entries) {
      await assertSafeHomePath(fs, homePath, entry.path);
    }
    await assertSafeHomePath(fs, homePath, ".nido/setup-transaction.json");
  } catch (error) {
    const message = getErrorMessage(error);
    if (message.includes("Nido Home path is not a directory")) {
      return {
        status: "blocked",
        findings: [
          {
            id: `path-type-conflict:${homePath}`,
            code: "path-type-conflict",
            severity: "conflict",
            message,
            path: homePath,
          },
        ],
      };
    }
    const isSymlink =
      message.includes("Nido Home path is a symlink") ||
      message.includes("Path traverses symlink inside Nido Home");
    return {
      status: "blocked",
      findings: [
        {
          id: isSymlink ? `unsafe-symlink:${homePath}` : "invalid-blueprint",
          code: isSymlink ? "unsafe-symlink" : "invalid-blueprint",
          severity: "conflict",
          message,
          path: homePath,
        },
      ],
    };
  }

  if (!approval.confirmed) {
    return {
      status: "blocked",
      findings: [
        {
          id: "approval-not-confirmed",
          code: "invalid-transaction",
          severity: "conflict",
          message: "Setup approval must be confirmed",
        },
      ],
    };
  }

  const blueprintConflicts = blueprint.findings.filter((f) => f.severity === "conflict");
  if (blueprintConflicts.length > 0) {
    return {
      status: "blocked",
      findings: blueprintConflicts,
    };
  }

  const unacknowledgedWarnings = blueprint.findings.filter(
    (f) => f.severity === "warning" && !approval.acknowledgedFindings.includes(f.id),
  );
  if (unacknowledgedWarnings.length > 0) {
    return {
      status: "blocked",
      findings: unacknowledgedWarnings,
    };
  }

  let existingTx: SetupTransaction | null = null;
  try {
    existingTx = await loadSetupTransaction(fs, homePath);
  } catch (error) {
    return {
      status: "blocked",
      findings: [
        {
          id: `invalid-transaction:${homePath}`,
          code: "invalid-transaction",
          severity: "conflict",
          message: getErrorMessage(error),
          path: homePath,
        },
      ],
    };
  }

  if (existingTx && existingTx.nestSlug !== blueprint.nest.slug) {
    return {
      status: "blocked",
      findings: [
        {
          id: `invalid-transaction:${homePath}`,
          code: "invalid-transaction",
          severity: "conflict",
          message: waitingTransactionMessage(existingTx, homePath, blueprint.nest.slug),
          path: homePath,
        },
      ],
    };
  }

  // Inspect the target again: the Home can change after review.
  const facts = await inspectHomeTarget(fs, homePath);

  if (facts.homeMarkerState === "invalid") {
    const homeJsonPath = join(homePath, ".nido", "home.json");
    return {
      status: "blocked",
      findings: [
        {
          id: `invalid-identity-metadata:${homeJsonPath}`,
          code: "invalid-identity-metadata",
          severity: "conflict",
          message: `Existing Home identity metadata at "${homeJsonPath}" is invalid`,
          path: homeJsonPath,
        },
      ],
    };
  }

  if (!facts.writable) {
    return {
      status: "blocked",
      findings: [
        {
          id: `target-not-writable:${homePath}`,
          code: "target-not-writable",
          severity: "conflict",
          message: `Target home path "${homePath}" is not writable`,
          path: homePath,
        },
      ],
    };
  }

  if (facts.status === "conflict") {
    return {
      status: "blocked",
      findings: [
        {
          id: `path-type-conflict:${homePath}`,
          code: "path-type-conflict",
          severity: "conflict",
          message: `Target path "${homePath}" exists but is not a directory (${facts.pathType})`,
          path: homePath,
        },
      ],
    };
  }

  if (facts.status === "non-nido") {
    return {
      status: "blocked",
      findings: [
        {
          id: `non-nido-target:${homePath}`,
          code: "non-nido-target",
          severity: "conflict",
          message: `Target directory "${homePath}" contains non-Nido files`,
          path: homePath,
        },
      ],
    };
  }

  let existingValidHomeMetadata: HomeMetadata | null = null;
  if (facts.status === "valid-nido") {
    const homeMeta = requireHomeMetadata(facts.existingHomeMarker);
    if (existingTx) {
      // A waiting transaction must fit the Home's list: its Nest listed exactly, or not at all yet.
      if (!transactionFitsHome(existingTx, homeMeta)) {
        return {
          status: "blocked",
          findings: [
            {
              id: `invalid-transaction:${homePath}`,
              code: "invalid-transaction",
              severity: "conflict",
              message: waitingTransactionMessage(existingTx, homePath, blueprint.nest.slug),
              path: homePath,
            },
          ],
        };
      }
    }
    existingValidHomeMetadata = homeMeta;

    // Check Home ownership before writing so rejected setups leave nothing behind.
    const owner = await checkHomeOwner({ homePath, callerId, platform: options?.platform }, fs);
    if (owner.kind === "refused") {
      return {
        status: "blocked",
        findings: [
          {
            id: `not-home-owner:${homePath}`,
            code: "not-home-owner",
            severity: "conflict",
            message: owner.message,
            path: homePath,
          },
        ],
      };
    }
  }

  if (facts.parentGitPath) {
    const gitFindingId = `parent-git-repository:${homePath}`;
    if (!approval.acknowledgedFindings.includes(gitFindingId)) {
      return {
        status: "blocked",
        findings: [
          {
            id: gitFindingId,
            code: "parent-git-repository",
            severity: "warning",
            message: `Target home path "${homePath}" is inside a parent Git repository at "${facts.parentGitPath}"`,
            path: homePath,
          },
        ],
      };
    }
  }

  const entryFindings = await inspectBlueprintEntries(fs, homePath, blueprint.entries);
  const unresolvedEntryFindings = entryFindings.filter((finding) => {
    if (finding.code === "file-content-mismatch") {
      const res = approval.resolutions?.[finding.id];
      if (res === "keep-existing" || res === "replace-with-nido" || res === "rename-existing") {
        return false;
      }
    }
    return true;
  });

  if (unresolvedEntryFindings.length > 0) {
    return {
      status: "blocked",
      findings: unresolvedEntryFindings,
    };
  }

  const nestDir = join(homePath, "nests", blueprint.nest.slug);
  let nestInspection;
  try {
    nestInspection = await inspectNestRecoveryMetadata(fs, homePath, blueprint.nest, existingTx);
  } catch (error) {
    const pathFinding = recoveryPathErrorToFinding(error, homePath);
    if (!pathFinding) throw error;
    return {
      status: "blocked",
      findings: [pathFinding],
    };
  }
  if (nestInspection.finding) {
    return {
      status: "blocked",
      findings: [nestInspection.finding],
    };
  }

  const nestExisted = nestInspection.exists;
  const nestId =
    nestInspection.onDiskId ?? existingTx?.nestId ?? (options?.idFactory ?? createId)();

  const projectBases = getProjectBasePaths(blueprint.selection);

  const projectIds: Record<string, string> = { ...blueprint.projectIds };
  const projectResults: ResolvedProjectIdentity[] = [];

  if (projectBases.length > 0 && blueprint.selection.exampleProjects.length > 0) {
    for (const projectBase of projectBases) {
      for (const subtype of blueprint.selection.exampleProjects) {
        const projectKey = `${projectBase}/${subtype}`;
        const projPath = join(nestDir, projectBase, subtype);
        const txProjectId = projectIds[projectKey];

        let projInspection;
        try {
          projInspection = await inspectProjectRecoveryMetadata(
            fs,
            homePath,
            projPath,
            txProjectId,
          );
        } catch (error) {
          const pathFinding = recoveryPathErrorToFinding(error, homePath);
          if (!pathFinding) throw error;
          return {
            status: "blocked",
            findings: [pathFinding],
          };
        }
        if (projInspection.finding) {
          return {
            status: "blocked",
            findings: [projInspection.finding],
          };
        }

        const pExisted = projInspection.exists;
        const pId = projectIds[projectKey];
        if (!pId) throw new Error(`Blueprint is missing Project UUID for ${projectKey}`);
        if (projInspection.onDiskId && projInspection.onDiskId !== pId) {
          return {
            status: "blocked",
            findings: [
              {
                id: `invalid-transaction:${projPath}`,
                code: "invalid-transaction",
                severity: "conflict",
                message: `Blueprint Project ID "${pId}" does not match on-disk Project ID "${projInspection.onDiskId}"`,
                path: projPath,
              },
            ],
          };
        }

        projectIds[projectKey] = pId;
        projectResults.push({
          id: pId,
          path: projPath,
          state: pExisted ? "reused" : "created",
        });
      }
    }
  }

  // The transaction is saved with its IDs before anything else is written, so a retry reuses them.
  const tx: SetupTransaction = {
    version: 1,
    status: "executing",
    startedAt: existingTx?.startedAt ?? new Date().toISOString(),
    nestSlug: blueprint.nest.slug,
    nestId,
    projectIds,
  };

  try {
    await assertSafeHomePath(fs, homePath, ".nido/setup-transaction.json");
    await saveSetupTransaction(fs, homePath, tx);

    // A first run writes the Home's Nest list itself, empty. The Nest goes on it below, the way
    // `nido nest adopt` adds one.
    if (existingValidHomeMetadata === null) {
      await assertSafeHomePath(fs, homePath, ".nido/home.json");
      const emptyHome: HomeMetadata = { version: 1, nests: [] };
      await fs.writeText(join(homePath, ".nido", "home.json"), JSON.stringify(emptyHome, null, 2));
    }

    for (const entry of blueprint.entries) {
      if (entry.kind === "directory") {
        await assertSafeHomePath(fs, homePath, entry.path);
        await fs.mkdir(join(homePath, entry.path));
      }
    }

    const backups: SetupBackupResult[] = [];
    for (const entry of blueprint.entries) {
      if (entry.kind === "file") {
        await assertSafeHomePath(fs, homePath, entry.path);
        const fullPath = join(homePath, entry.path);
        const st = await fs.stat(fullPath);
        if (!st) {
          await fs.mkdir(dirname(fullPath));
          await fs.writeText(fullPath, entry.content);
        } else {
          const existingText = await fs.readText(fullPath);
          if (existingText !== entry.content) {
            const findingId = `file-content-mismatch:${entry.path}`;
            const res = approval.resolutions?.[findingId];
            if (res === "replace-with-nido") {
              await assertSafeHomePath(fs, homePath, entry.path);
              await fs.writeText(fullPath, entry.content);
            } else if (res === "rename-existing") {
              const backupPath = await getNextBackupPath(fs, fullPath);
              const backupRel = relative(homePath, backupPath);
              await assertSafeHomePath(fs, homePath, entry.path);
              await assertSafeHomePath(fs, homePath, backupRel);
              await fs.rename(fullPath, backupPath);
              await fs.writeText(fullPath, entry.content);
              backups.push({ originalPath: fullPath, backupPath });
            }
            // keep-existing: leave untouched
          }
        }
      }
    }

    // Adopt writes the Nest's `nest.json`, a missing `inbox/` or `archive/`, and its entry in the
    // Home's list, with its own checks. A run that stopped after that finds the Nest listed.
    const listed = (await readHomeNestList(homePath, fs)).metadata.nests.some(
      (nest) => nest.id === nestId && nest.slug === blueprint.nest.slug,
    );
    if (!listed) {
      await adoptNest({
        homePath,
        folder: nestDir,
        slug: blueprint.nest.slug,
        displayName: blueprint.nest.displayName,
        purpose: blueprint.nest.purpose,
        ...(blueprint.nest.layout && { layout: blueprint.nest.layout }),
        callerId,
        ...(options?.platform && { platform: options.platform }),
        fs,
        idFactory: () => nestId,
        action: `Unable to set up the Nest at \`${nestDir}\``,
        command: "nido setup",
      });
    }

    await assertSafeHomePath(fs, homePath, ".nido/setup-transaction.json");
    await removeSetupTransaction(fs, homePath);

    return {
      status: "complete",
      result: {
        homePath,
        nest: {
          id: nestId,
          path: nestDir,
          state: nestExisted ? "reused" : "created",
        },
        projects: projectResults.map(({ id, path, state }) => ({ id, path, state })),
        backups,
      },
    };
  } catch (error) {
    if (error instanceof NestChangeError && error.code !== "file-error") {
      return {
        status: "blocked",
        findings: [
          {
            id: `${error.code === "not-owner" ? "not-home-owner" : "invalid-blueprint"}:${nestDir}`,
            code: error.code === "not-owner" ? "not-home-owner" : "invalid-blueprint",
            severity: "conflict",
            message: error.message,
            path: nestDir,
          },
        ],
      };
    }
    if (
      error instanceof Error &&
      (error.message.includes("Path traverses symlink inside Nido Home") ||
        error.message.includes("Nido Home path is a symlink"))
    ) {
      return {
        status: "blocked",
        findings: [
          {
            id: `unsafe-symlink:${homePath}`,
            code: "unsafe-symlink",
            severity: "conflict",
            message: error.message,
            path: homePath,
          },
        ],
      };
    }
    // Adding the Nest words a file error plainly and keeps the error itself as the cause.
    const code = fileErrorCode(error instanceof NestChangeError ? error.cause : error);
    if (code === "EACCES" || code === "EPERM") {
      return {
        status: "blocked",
        findings: [
          {
            id: `target-not-writable:${homePath}`,
            code: "target-not-writable",
            severity: "conflict",
            message: getErrorMessage(error),
            path: homePath,
          },
        ],
      };
    }
    if (
      code === "ENOSPC" ||
      code === "EIO" ||
      code === "EBUSY" ||
      code === "EMFILE" ||
      code === "ENFILE"
    ) {
      return {
        status: "interrupted",
        findings: [
          {
            id: `interrupted:${homePath}`,
            code: "partial-nido-target",
            severity: "warning",
            message: getErrorMessage(error),
            path: homePath,
          },
        ],
      };
    }
    throw error;
  }
}
