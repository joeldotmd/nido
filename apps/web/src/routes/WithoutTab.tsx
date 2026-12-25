import { useRouterState } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { useWorkspace } from "@/components/nido/workspace-context";

/**
 * In place of an item or chat that couldn't be shown: tells the tabs, which keep a tab at this
 * address.
 */
export function WithoutTab({ children }: { children: ReactNode }) {
  const { showNoTab } = useWorkspace();
  // The address this error shows at: while the next address loads, this one still shows.
  const shownAt = useRouterState({ select: (state) => state.resolvedLocation?.href ?? null });
  useEffect(() => {
    if (shownAt !== null) showNoTab(shownAt);
  }, [showNoTab, shownAt]);
  return children;
}
