import { join, sep } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import { inspectHomeTarget } from "../filesystem/inspect.js";
import { normalizeHomeBasePath, normalizeHomePath, slugifyNestName } from "../path.js";
import { resolveSetupSelection } from "./selection.js";
import { resolveBlueprintEntries } from "./entries.js";
import { inspectBlueprintEntries } from "../filesystem/compare.js";
import { createId } from "../../utils/id.js";
import {
  loadSetupTransaction,
  transactionFitsHome,
  waitingTransactionMessage,
  type SetupTransaction,
} from "../execution/recovery.js";
import {
  getProjectBasePaths,
  inspectProjectRecoveryMetadata,
  inspectSetupRecoveryState,
} from "../execution/recovery-inspection.js";
import { recoveryPathErrorToFinding } from "../filesystem/path-safety.js";
import { inspectPathChain } from "../../filesystem/path-safety.js";
import { findNestTopFolders, type NestTopFolders } from "../../nests/nest-top-folders.js";
import { AdoptFolderError, checkAdoptFolder } from "../../nests/adopt-folder.js";
import { findNidoNestRoot } from "../../content/nido-roots.js";
import { isInternalPath } from "../../filesystem/nest-exclusions.js";
import { HomeMetadataSchema, type HomeMetadata } from "../execution/metadata.js";
import type {
  CreateSetupBlueprintResult,
  SetupBlueprint,
  SetupDraft,
  SetupFinding,
  SetupIssue,
} from "../types.js";
import type { NidoTemplate } from "../../templates/types.js";

function requireHomeMetadata(value: unknown): HomeMetadata {
  const result = HomeMetadataSchema.safeParse(value);
  if (!result.success) {
    throw new Error("Expected validated Home metadata from target inspection");
  }
  return result.data;
}

export async function createSetupBlueprint(
  draft: SetupDraft,
  options?: {
    fs?: FileSystem;
    templates?: NidoTemplate[];
    idFactory?: () => string;
  },
): Promise<CreateSetupBlueprintResult> {
  const issues: SetupIssue[] = [];

  if (!draft.homePath?.trim() && (!draft.homeBasePath || draft.homeBasePath.trim() === "")) {
    issues.push({
      code: "required",
      field: "homeBasePath",
      message: "Home base path is required",
    });
  }

  if (!draft.nest?.displayName || draft.nest.displayName.trim() === "") {
    issues.push({
      code: "required",
      field: "nest.displayName",
      message: "Nest display name is required",
    });
  }

  if (!draft.nest?.purpose) {
    issues.push({
      code: "required",
      field: "nest.purpose",
      message: "Nest purpose is required",
    });
  } else {
    if (draft.nest.purpose === "personal-work") {
      if (!draft.nest.layout) {
        issues.push({
          code: "required",
          field: "nest.layout",
          message: "Layout (shared or grouped) is required for personal-work nest purpose",
        });
      }
    } else {
      if (draft.nest.layout !== undefined) {
        issues.push({
          code: "invalid-combination",
          field: "nest.layout",
          message: "Layout is only valid for personal-work nest purpose",
        });
      }
    }
  }

  if (!draft.mode) {
    issues.push({
      code: "required",
      field: "mode",
      message: "Setup mode is required",
    });
  } else if (draft.mode === "customize") {
    if (!draft.customization) {
      issues.push({
        code: "required",
        field: "customization",
        message: "Customization details are required when mode is customize",
      });
    } else {
      if (draft.nest?.layout === "grouped") {
        if (!draft.customization.branchModules) {
          issues.push({
            code: "required",
            field: "customization.branchModules",
            message: "Branch modules customization is required for grouped layout",
          });
        }
      } else {
        if (!draft.customization.nestModules) {
          issues.push({
            code: "required",
            field: "customization.nestModules",
            message: "Nest modules customization is required for standard layout",
          });
        }
      }
    }
  }

  const slug = draft.nest?.displayName ? slugifyNestName(draft.nest.displayName) : "";
  if (draft.nest?.displayName && slug.length === 0) {
    issues.push({
      code: "invalid-name",
      field: "nest.displayName",
      message: "Nest display name must contain alphanumeric characters",
    });
  }

  if (issues.length > 0) {
    return { status: "invalid", issues };
  }

  const { basePath, homePath } = draft.homePath?.trim()
    ? normalizeHomePath(draft.homePath)
    : normalizeHomeBasePath(draft.homeBasePath);

  const fs = options?.fs ?? nodeFileSystem;
  const facts = await inspectHomeTarget(fs, homePath);

  let loadedTx: SetupTransaction | null = null;
  let loadedTxError: Error | null = null;
  if (facts.status === "partial-nido" || facts.status === "valid-nido") {
    try {
      loadedTx = await loadSetupTransaction(fs, homePath);
    } catch (error) {
      loadedTxError = error instanceof Error ? error : new Error(String(error));
    }
  }

  // Pick another slug when this Home already lists it or has a folder with that name.
  let nestSlug = slug;
  let nestDisplayName = draft.nest.displayName;
  if (
    facts.status === "valid-nido" &&
    facts.existingHomeMarker &&
    !(loadedTx && loadedTx.nestSlug === slug)
  ) {
    const existingHome = requireHomeMetadata(facts.existingHomeMarker);
    const isSlugTaken = async (candidateSlug: string): Promise<boolean> => {
      if (existingHome.nests?.some((n) => n.slug === candidateSlug)) {
        return true;
      }
      const st = await fs.stat(join(homePath, "nests", candidateSlug));
      return st !== null;
    };

    let counter = 2;
    while (await isSlugTaken(nestSlug)) {
      nestSlug = `${slug}-${counter}`;
      nestDisplayName = `${draft.nest.displayName} ${counter}`;
      counter++;
    }
  }

  const nestPath = join(homePath, "nests", nestSlug);

  // A Nest folder that's already there keeps its `Inbox/` or `Archive/`, whatever the capitals. An
  // unsafe path isn't read here: the entry checks below report it.
  let topFolders: NestTopFolders["folders"] | undefined;
  if (
    (facts.status === "partial-nido" || facts.status === "valid-nido") &&
    !(await inspectPathChain(fs, homePath, `nests/${nestSlug}`)) &&
    (await fs.stat(nestPath))?.kind === "directory"
  ) {
    topFolders = (await findNestTopFolders(nestPath, fs)).folders;
  }

  // Run adopt's folder rules now. Setup adds the Nest through adopt, which would otherwise refuse
  // it only after the template is written. A new folder still mustn't land inside a Nest.
  let nestFolderReason: string | null = null;
  if (topFolders) {
    try {
      await checkAdoptFolder(
        {
          folder: nestPath,
          displayName: nestDisplayName,
          purpose: draft.nest.purpose!,
          command: "nido setup",
        },
        { fs },
      );
    } catch (error) {
      if (!(error instanceof AdoptFolderError)) throw error;
      // Setup inspects the Nest's own metadata itself, with findings of its own.
      if (error.code !== "invalid-nest-json") nestFolderReason = error.reason;
    }
  } else if (isInternalPath(nestPath.split(sep).join("/"))) {
    // The same words as adopt's refusal.
    nestFolderReason = "it's inside a `.nido` or `.git` folder.";
  } else {
    const nestAbove = await findNidoNestRoot(homePath, fs);
    if (nestAbove) nestFolderReason = `it's inside the Nest at \`${nestAbove}\`.`;
  }

  const selection = resolveSetupSelection(draft);

  const projectIds: Record<string, string> = { ...(loadedTx?.projectIds ?? {}) };
  const projectIdentityFindings: SetupFinding[] = [];
  for (const projectBase of getProjectBasePaths(selection)) {
    for (const subtype of selection.exampleProjects) {
      const projectKey = `${projectBase}/${subtype}`;
      const projPath = join(nestPath, projectBase, subtype);
      const txProjectId = projectIds[projectKey];
      let onDiskId: string | undefined;

      if (facts.status === "partial-nido" || facts.status === "valid-nido") {
        try {
          const inspection = await inspectProjectRecoveryMetadata(
            fs,
            homePath,
            projPath,
            txProjectId,
          );
          onDiskId = inspection.onDiskId;
          if (inspection.finding) projectIdentityFindings.push(inspection.finding);
        } catch (error) {
          const pathFinding = recoveryPathErrorToFinding(error, homePath);
          if (!pathFinding) throw error;
          projectIdentityFindings.push(pathFinding);
        }
      }

      projectIds[projectKey] = onDiskId ?? txProjectId ?? (options?.idFactory ?? createId)();
    }
  }

  const entries = resolveBlueprintEntries({
    homePath,
    nest: {
      slug: nestSlug,
      displayName: nestDisplayName,
      purpose: draft.nest.purpose!,
      layout: draft.nest.layout,
    },
    selection,
    projectIds,
    templates: options?.templates,
    topFolders,
  });

  const isInspectable =
    facts.status === "empty" || facts.status === "partial-nido" || facts.status === "valid-nido";

  let entryFindings: SetupFinding[] = [];
  let entryPathFinding: SetupFinding | null = null;
  if (isInspectable) {
    try {
      entryFindings = await inspectBlueprintEntries(fs, homePath, entries);
    } catch (error) {
      entryPathFinding = recoveryPathErrorToFinding(error, homePath);
      if (!entryPathFinding) throw error;
    }
  }

  const findings: SetupFinding[] = [];
  if (entryPathFinding) {
    findings.push(entryPathFinding);
  }

  if (facts.parentGitPath) {
    findings.push({
      id: `parent-git-repository:${facts.homePath}`,
      code: "parent-git-repository",
      severity: "warning",
      message: `Target home path "${facts.homePath}" is inside a parent Git repository at "${facts.parentGitPath}"`,
      path: facts.homePath,
    });
  }

  if (!facts.writable) {
    findings.push({
      id: `target-not-writable:${facts.homePath}`,
      code: "target-not-writable",
      severity: "conflict",
      message: `Target home path "${facts.homePath}" is not writable`,
      path: facts.homePath,
    });
  }

  if (facts.status === "conflict") {
    findings.push({
      id: `path-type-conflict:${facts.homePath}`,
      code: "path-type-conflict",
      severity: "conflict",
      message: `Target path "${facts.homePath}" exists but is not a directory (${facts.pathType})`,
      path: facts.homePath,
    });
  } else if (facts.status === "non-nido") {
    findings.push({
      id: `non-nido-target:${facts.homePath}`,
      code: "non-nido-target",
      severity: "conflict",
      message: `Target directory "${facts.homePath}" contains non-Nido files`,
      path: facts.homePath,
    });
  }

  if (facts.status === "partial-nido") {
    findings.push({
      id: `partial-nido-target:${facts.homePath}`,
      code: "partial-nido-target",
      severity: "warning",
      message: `Target directory "${facts.homePath}" contains a partial Nido setup`,
      path: facts.homePath,
    });
    if (facts.homeMarkerState === "invalid") {
      const homeJsonPath = join(facts.homePath, ".nido", "home.json");
      findings.push({
        id: `invalid-identity-metadata:${homeJsonPath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Existing Home identity metadata at "${homeJsonPath}" is invalid`,
        path: homeJsonPath,
      });
    }
    if (loadedTxError) {
      findings.push({
        id: `invalid-transaction:${facts.homePath}`,
        code: "invalid-transaction",
        severity: "conflict",
        message: loadedTxError.message,
        path: facts.homePath,
      });
    }
  } else if (facts.status === "valid-nido") {
    if (loadedTxError) {
      findings.push({
        id: `invalid-transaction:${facts.homePath}`,
        code: "invalid-transaction",
        severity: "conflict",
        message: loadedTxError.message,
        path: facts.homePath,
      });
    } else if (
      loadedTx &&
      (loadedTx.nestSlug !== nestSlug ||
        !transactionFitsHome(loadedTx, requireHomeMetadata(facts.existingHomeMarker)))
    ) {
      findings.push({
        id: `invalid-transaction:${facts.homePath}`,
        code: "invalid-transaction",
        severity: "conflict",
        message: waitingTransactionMessage(loadedTx, facts.homePath, nestSlug),
        path: facts.homePath,
      });
    }
  }

  for (const ef of entryFindings) {
    if (!findings.some((f) => f.id === ef.id)) {
      findings.push(ef);
    }
  }

  for (const projectFinding of projectIdentityFindings) {
    if (!findings.some((finding) => finding.id === projectFinding.id)) {
      findings.push(projectFinding);
    }
  }

  if (nestFolderReason) {
    findings.push({
      id: `invalid-nest-folder:${nestPath}`,
      code: "invalid-nest-folder",
      severity: "conflict",
      message: `Unable to set up the Nest at \`${nestPath}\`: ${nestFolderReason}`,
      path: nestPath,
    });
  }

  const blueprint: SetupBlueprint = {
    home: { basePath, path: homePath },
    nest: {
      displayName: nestDisplayName,
      slug: nestSlug,
      path: nestPath,
      purpose: draft.nest.purpose!,
      layout: draft.nest.layout,
    },
    mode: draft.mode!,
    selection,
    projectIds,
    entries,
    findings,
  };

  if (facts.status === "partial-nido" || facts.status === "valid-nido") {
    try {
      const recoveryFindings = await inspectSetupRecoveryState(fs, blueprint, loadedTx);
      for (const rf of recoveryFindings) {
        if (!findings.some((f) => f.id === rf.id)) {
          findings.push(rf);
        }
      }
    } catch (error) {
      const pathFinding = recoveryPathErrorToFinding(error, homePath);
      if (!pathFinding) {
        throw error;
      }
      if (!findings.some((f) => f.id === pathFinding.id)) {
        findings.push(pathFinding);
      }
    }
  }

  return {
    status: "success",
    blueprint,
  };
}
