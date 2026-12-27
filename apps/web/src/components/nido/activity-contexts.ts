import type { ActivityBarContext } from "@nido/ui";
import type { ActivityContext } from "./workspace-types";

/** Names and icons for list views in their default order. */
export const ACTIVITY_CONTEXTS: readonly ActivityBarContext<ActivityContext>[] = [
  { id: "explorer", label: "Explorer", icon: "ui.projection.explorer" },
  { id: "pages", label: "Pages", icon: "ui.projection.pages" },
  { id: "projects", label: "Projects", icon: "ui.navigation.projects" },
  { id: "chats", label: "Chats", icon: "ui.projection.chats" },
];
