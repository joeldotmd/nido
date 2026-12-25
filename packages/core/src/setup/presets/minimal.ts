import type { SetupPreset } from "./types.js";

export const minimalPreset: SetupPreset = {
  mode: "minimal",

  nestModules: {
    projects: true,
    areas: true,
    resources: true,
    journal: false,
  },

  planningTemplates: [],

  exampleProjects: [],

  editable: false,
};
