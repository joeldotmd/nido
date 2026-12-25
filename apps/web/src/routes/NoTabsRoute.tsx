import { EmptyTabsPanel } from "@/components/nido/EmptyTabsPanel";
import { OpenNestButton } from "@/components/nido/OpenNestButton";
import { useWorkspace } from "@/components/nido/workspace-context";
import { Button } from "@nido/ui";

/**
 * `/n/<nest>/no-tabs`: the empty panel, with "Reopen closed tab" and "Open Nest". With tabs open,
 * the shell shows the tab used last instead.
 */
export function NoTabsRoute() {
  const { canReopenTabs, reopenTabs } = useWorkspace();
  return (
    <EmptyTabsPanel
      actions={
        <>
          <Button variant="outline" disabled={!canReopenTabs} onClick={reopenTabs}>
            Reopen closed tab
          </Button>
          <OpenNestButton />
        </>
      }
    />
  );
}
