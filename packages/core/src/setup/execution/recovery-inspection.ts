import { join, relative } from "node:path";
import { readNidoPageMetadata, type NidoPageMetadata } from "../../content/page-metadata.js";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { assertSafeHomePath } from "../filesystem/path-safety.js";
import { NestMetadataSchema, type NestMetadata } from "./metadata.js";
import type { SetupBlueprint, SetupFinding } from "../types.js";
import type { SetupTransaction } from "./recovery.js";

export function getProjectBasePaths(selection: SetupBlueprint["selection"]): string[] {
  if (selection.modules.kind === "grouped") {
    const bases: string[] = [];
    if (selection.modules.personal.projects) {
      bases.push("personal/projects");
    }
    if (selection.modules.work.projects) {
      bases.push("work/projects");
    }
    return bases;
  }
  return selection.modules.projects ? ["projects"] : [];
}

export function getProjectBasePath(selection: SetupBlueprint["selection"]): string | undefined {
  const bases = getProjectBasePaths(selection);
  return bases[0];
}

export interface NestRecoveryInspection {
  finding?: SetupFinding;
  onDiskId?: string;
  exists: boolean;
  metadata?: NestMetadata;
}

export interface ProjectRecoveryInspection {
  finding?: SetupFinding;
  onDiskId?: string;
  exists: boolean;
  metadata?: NidoPageMetadata;
}

export async function inspectNestRecoveryMetadata(
  fs: FileSystem,
  homePath: string,
  nest: SetupBlueprint["nest"],
  tx: SetupTransaction | null,
): Promise<NestRecoveryInspection> {
  const nestDir = join(homePath, "nests", nest.slug);
  const nestJsonPath = join(nestDir, ".nido", "nest.json");
  const nestJsonRelative = relative(homePath, nestJsonPath);
  await assertSafeHomePath(fs, homePath, nestJsonRelative);
  const stat = await fs.stat(nestJsonPath);

  if (!stat) {
    return { exists: false };
  }

  if (stat.kind !== "file") {
    return {
      exists: true,
      finding: {
        id: `invalid-identity-metadata:${nestJsonPath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Existing Nest identity metadata at "${nestJsonPath}" is not a file`,
        path: nestJsonPath,
      },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readText(nestJsonPath));
  } catch {
    return {
      exists: true,
      finding: {
        id: `invalid-identity-metadata:${nestJsonPath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Malformed JSON in Nest identity metadata at "${nestJsonPath}"`,
        path: nestJsonPath,
      },
    };
  }

  const nestParseResult = NestMetadataSchema.safeParse(parsed);
  if (!nestParseResult.success) {
    return {
      exists: true,
      finding: {
        id: `invalid-identity-metadata:${nestJsonPath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Invalid Nest identity metadata at "${nestJsonPath}": ${nestParseResult.error.message}`,
        path: nestJsonPath,
      },
    };
  }

  const onDiskNestMetadata = nestParseResult.data;
  const onDiskNestId = onDiskNestMetadata.id;

  if (tx?.nestId && tx.nestId !== onDiskNestId) {
    return {
      exists: true,
      onDiskId: onDiskNestId,
      metadata: onDiskNestMetadata,
      finding: {
        id: `identity-conflict:${nestJsonPath}`,
        code: "invalid-transaction",
        severity: "conflict",
        message: `Transaction nest ID "${tx.nestId}" does not match on-disk nest ID "${onDiskNestId}"`,
        path: nestJsonPath,
      },
    };
  }

  const expectedNestMetadata = {
    version: 1 as const,
    id: onDiskNestId,
    displayName: nest.displayName,
    purpose: nest.purpose,
    ...(nest.layout === undefined ? {} : { layout: nest.layout }),
  };

  const matchesExpected =
    onDiskNestMetadata.version === expectedNestMetadata.version &&
    onDiskNestMetadata.id === expectedNestMetadata.id &&
    onDiskNestMetadata.displayName === expectedNestMetadata.displayName &&
    onDiskNestMetadata.purpose === expectedNestMetadata.purpose &&
    onDiskNestMetadata.layout === expectedNestMetadata.layout;

  if (!matchesExpected) {
    return {
      exists: true,
      onDiskId: onDiskNestId,
      metadata: onDiskNestMetadata,
      finding: {
        id: `invalid-identity-metadata:${nestJsonPath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Existing Nest identity metadata at "${nestJsonPath}" does not match expected blueprint metadata`,
        path: nestJsonPath,
      },
    };
  }

  return {
    exists: true,
    onDiskId: onDiskNestId,
    metadata: onDiskNestMetadata,
  };
}

export async function inspectProjectRecoveryMetadata(
  fs: FileSystem,
  homePath: string,
  projPath: string,
  txProjectId?: string,
): Promise<ProjectRecoveryInspection> {
  const pagePath = join(projPath, "page.md");
  const pageRelative = relative(homePath, pagePath);
  await assertSafeHomePath(fs, homePath, pageRelative);
  const stat = await fs.stat(pagePath);

  if (!stat) {
    return { exists: false };
  }

  if (stat.kind !== "file") {
    return {
      exists: true,
      finding: {
        id: `invalid-identity-metadata:${pagePath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Existing Project page metadata at "${pagePath}" is not a file`,
        path: pagePath,
      },
    };
  }

  let metadata: NidoPageMetadata | null;
  try {
    metadata = readNidoPageMetadata(await fs.readText(pagePath));
  } catch (error) {
    return {
      exists: true,
      finding: {
        id: `invalid-identity-metadata:${pagePath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Invalid Project page metadata at "${pagePath}": ${
          error instanceof Error ? error.message : String(error)
        }`,
        path: pagePath,
      },
    };
  }

  if (!metadata || metadata.role !== "project") {
    return {
      exists: true,
      finding: {
        id: `invalid-identity-metadata:${pagePath}`,
        code: "invalid-identity-metadata",
        severity: "conflict",
        message: `Existing Project root page at "${pagePath}" is missing canonical role: project metadata`,
        path: pagePath,
      },
    };
  }

  const onDiskProjId = metadata.id;
  if (txProjectId && txProjectId !== onDiskProjId) {
    return {
      exists: true,
      onDiskId: onDiskProjId,
      metadata,
      finding: {
        id: `identity-conflict:${pagePath}`,
        code: "invalid-transaction",
        severity: "conflict",
        message: `Transaction project ID "${txProjectId}" does not match on-disk project ID "${onDiskProjId}"`,
        path: pagePath,
      },
    };
  }

  return {
    exists: true,
    onDiskId: onDiskProjId,
    metadata,
  };
}

export async function inspectSetupRecoveryState(
  fs: FileSystem,
  blueprint: SetupBlueprint,
  tx: SetupTransaction | null,
): Promise<SetupFinding[]> {
  const findings: SetupFinding[] = [];

  // Inspect requested Nest metadata
  const nestInspection = await inspectNestRecoveryMetadata(
    fs,
    blueprint.home.path,
    blueprint.nest,
    tx,
  );
  if (nestInspection.finding) {
    findings.push(nestInspection.finding);
  }

  // Inspect selected Project metadata
  const nestDir = join(blueprint.home.path, "nests", blueprint.nest.slug);
  const projectBases = getProjectBasePaths(blueprint.selection);

  if (projectBases.length > 0 && blueprint.selection.exampleProjects.length > 0) {
    for (const projectBase of projectBases) {
      for (const subtype of blueprint.selection.exampleProjects) {
        const projectKey = `${projectBase}/${subtype}`;
        const projPath = join(nestDir, projectBase, subtype);
        const txProjectId = tx?.projectIds[projectKey];
        const projInspection = await inspectProjectRecoveryMetadata(
          fs,
          blueprint.home.path,
          projPath,
          txProjectId,
        );
        if (projInspection.finding) {
          findings.push(projInspection.finding);
        }
      }
    }
  }

  return findings;
}
