import type { SemanticIconProvider } from "./icon-provider-types";

export const roleSemanticIconProvider: SemanticIconProvider = {
  resolve(kind, { expanded }) {
    switch (kind) {
      case "page":
        return { type: "role", icon: "nido.page" };
      case "project":
        return { type: "role", icon: "nido.project" };
      case "container":
        return {
          type: "role",
          icon: expanded ? "nido.container.expanded" : "nido.container.collapsed",
        };
      case "reference":
        return { type: "role", icon: "nido.reference" };
      case "repository":
        return { type: "role", icon: "nido.repository" };
    }
  },
};
