import { getSetupPreset } from "../presets/index.js";
import type {
  PlanningTemplateSubtype,
  ProjectTemplateSubtype,
  SetupMode,
} from "../presets/types.js";
import type { ModuleSelection, ResolvedModuleSelection, SetupDraft } from "../types.js";

export type ResolvedSetupSelection = {
  modules: ResolvedModuleSelection;
  planningTemplates: PlanningTemplateSubtype[];
  exampleProjects: ProjectTemplateSubtype[];
};

const DEFAULT_PAR: ModuleSelection = {
  projects: true,
  areas: true,
  resources: true,
};

export function resolveSetupSelection(draft: SetupDraft): ResolvedSetupSelection {
  const mode: SetupMode = draft.mode ?? "minimal";
  const isGrouped = draft.nest.layout === "grouped";

  if (mode === "minimal") {
    const preset = getSetupPreset("minimal");
    const modules: ResolvedModuleSelection = isGrouped
      ? {
          kind: "grouped",
          personal: { ...DEFAULT_PAR },
          work: { ...DEFAULT_PAR },
          journal: preset.nestModules.journal,
        }
      : {
          kind: "nest",
          ...preset.nestModules,
        };

    return {
      modules,
      planningTemplates: [...preset.planningTemplates],
      exampleProjects: [...preset.exampleProjects],
    };
  }

  if (mode === "full") {
    const preset = getSetupPreset("full");
    const modules: ResolvedModuleSelection = isGrouped
      ? {
          kind: "grouped",
          personal: { ...DEFAULT_PAR },
          work: { ...DEFAULT_PAR },
          journal: preset.nestModules.journal,
        }
      : {
          kind: "nest",
          ...preset.nestModules,
        };

    return {
      modules,
      planningTemplates: [...preset.planningTemplates],
      exampleProjects: [...preset.exampleProjects],
    };
  }

  // customize mode
  const cust = draft.customization;
  const journal = cust?.journal ?? false;
  const planningTemplates = cust?.planningTemplates ? [...cust.planningTemplates] : [];
  const exampleProjects = cust?.exampleProjects ? [...cust.exampleProjects] : [];

  if (isGrouped) {
    const personal = cust?.branchModules?.personal ?? { ...DEFAULT_PAR };
    const work = cust?.branchModules?.work ?? { ...DEFAULT_PAR };
    return {
      modules: {
        kind: "grouped",
        personal,
        work,
        journal,
      },
      planningTemplates,
      exampleProjects,
    };
  }

  const nestModules: ModuleSelection = cust?.nestModules ?? { ...DEFAULT_PAR };
  return {
    modules: {
      kind: "nest",
      ...nestModules,
      journal,
    },
    planningTemplates,
    exampleProjects,
  };
}
