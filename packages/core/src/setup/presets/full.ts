import type { SetupPreset } from "./types.js";

export const fullPreset: SetupPreset = {
  mode: "full",
  nestModules: { projects: true, areas: true, resources: true, journal: true },
  planningTemplates: ["todo", "agenda", "roadmap", "kanban", "milestones", "timeline"],
  exampleProjects: ["software", "general", "research", "lightweight"],
  editable: false,
};
