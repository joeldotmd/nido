import { activityContextOrder } from "@nido/core/setting-choices";
import type { ActivityBarContext } from "@nido/ui";
import type { ActivityContext } from "./workspace-types";

/** The activity bar's contexts in their default order, top to bottom: Explorer, Pages, Projects, then Chats. */
export const ACTIVITY_CONTEXTS: readonly ActivityBarContext<ActivityContext>[] = [
  { id: "explorer", label: "Explorer", icon: "ui.projection.explorer" },
  { id: "pages", label: "Pages", icon: "ui.projection.pages" },
  { id: "projects", label: "Projects", icon: "ui.navigation.projects" },
  { id: "chats", label: "Chats", icon: "ui.projection.chats" },
];

/** Every context in `order` (`activityBar.order`), those it leaves out last (`activityContextOrder`). */
export function contextsInOrder(
  order: readonly ActivityContext[],
): ActivityBarContext<ActivityContext>[] {
  return activityContextOrder(order).flatMap(
    (id) => ACTIVITY_CONTEXTS.find((context) => context.id === id) ?? [],
  );
}
