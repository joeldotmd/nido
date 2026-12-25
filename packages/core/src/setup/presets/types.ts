export type SetupMode = "minimal" | "full" | "customize";
export type PlanningTemplateSubtype =
  "todo" | "agenda" | "roadmap" | "kanban" | "milestones" | "timeline";
export type ProjectTemplateSubtype = "software" | "general" | "research" | "lightweight";

export interface SetupPreset {
  mode: SetupMode;
  nestModules: {
    projects: boolean;
    areas: boolean;
    resources: boolean;
    journal: boolean;
  };
  planningTemplates: PlanningTemplateSubtype[];
  exampleProjects: ProjectTemplateSubtype[];
  editable: boolean;
}
