import type {
  PlanningTemplateSubtype,
  ProjectTemplateSubtype,
  SetupMode,
} from "./presets/types.js";

// Raw user choices while walking setup prompts. Kept partial until everything is answered.
export type NestPurpose = "personal" | "work" | "personal-work";
export type PersonalWorkLayout = "shared" | "grouped";
export type ModuleSelection = {
  projects: boolean;
  areas: boolean;
  resources: boolean;
};

export type SetupCustomization = {
  nestModules?: ModuleSelection;
  branchModules?: { personal: ModuleSelection; work: ModuleSelection };
  journal: boolean;
  planningTemplates: PlanningTemplateSubtype[];
  exampleProjects: ProjectTemplateSubtype[];
};

export type SetupDraft = {
  homeBasePath: string;
  /** An existing Home to work in, used exactly as given (the Home saved by setup). Without it, the Home is `<homeBasePath>/nido`. */
  homePath?: string;
  nest: {
    displayName: string;
    purpose?: NestPurpose;
    layout?: PersonalWorkLayout;
  };
  mode?: SetupMode;
  customization?: SetupCustomization;
};

// Validation errors when a draft is missing fields or has conflicting choices.
export type SetupIssue = {
  code: "required" | "invalid-combination" | "invalid-path" | "invalid-name";
  message: string;
  field?: string;
};

// Pre-flight checks before touching disk. Flags collisions, nested git repos, and existing folders.
export type SetupResolutionOption = "keep-existing" | "replace-with-nido" | "rename-existing";

export type SetupFindingCode =
  | "parent-git-repository"
  | "non-nido-target"
  | "partial-nido-target"
  | "existing-nido-home"
  | "path-type-conflict"
  | "file-content-mismatch"
  | "target-not-writable"
  | "unsafe-symlink"
  | "invalid-transaction"
  | "invalid-blueprint"
  | "invalid-identity-metadata"
  | "not-home-owner"
  | "invalid-nest-folder";

export type SetupFinding = {
  id: string;
  code: SetupFindingCode;
  severity: "warning" | "conflict";
  message: string;
  path?: string;
  resolutions?: SetupResolutionOption[];
};

// The preview plan. Generates all files and folders in memory first so the user can review before anything is written to disk.
export type BlueprintEntry =
  | { kind: "directory"; path: string }
  | {
      kind: "file";
      path: string;
      content: string;
      source?: { kind: "template" | "generated"; id: string };
    };

export type ResolvedModuleSelection =
  | {
      kind: "nest";
      projects: boolean;
      areas: boolean;
      resources: boolean;
      journal: boolean;
    }
  | {
      kind: "grouped";
      personal: ModuleSelection;
      work: ModuleSelection;
      journal: boolean;
    };

export type SetupBlueprint = {
  home: { basePath: string; path: string };
  nest: {
    displayName: string;
    slug: string;
    path: string;
    purpose: NestPurpose;
    layout?: PersonalWorkLayout;
  };
  mode: SetupMode;
  selection: {
    modules: ResolvedModuleSelection;
    planningTemplates: PlanningTemplateSubtype[];
    exampleProjects: ProjectTemplateSubtype[];
  };
  projectIds: Record<string, string>;
  entries: BlueprintEntry[];
  findings: SetupFinding[];
};

export type CreateSetupBlueprintResult =
  { status: "success"; blueprint: SetupBlueprint } | { status: "invalid"; issues: SetupIssue[] };

// Requires explicit user sign-off on any findings and resolutions, then writes files transactionally with rollback on failure.
export type SetupApproval = {
  confirmed: true;
  acknowledgedFindings: string[];
  resolutions?: Record<string, SetupResolutionOption>;
};

export type SetupObjectResult = {
  id: string;
  path: string;
  state: "created" | "reused";
};

export type SetupBackupResult = {
  originalPath: string;
  backupPath: string;
};

export type SetupResult = {
  homePath: string;
  nest: SetupObjectResult;
  projects: SetupObjectResult[];
  backups?: SetupBackupResult[];
};

export type ExecuteSetupBlueprintResult =
  | { status: "complete"; result: SetupResult }
  | { status: "blocked"; findings: SetupFinding[] }
  | { status: "interrupted"; findings: SetupFinding[] };
