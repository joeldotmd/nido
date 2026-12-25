import { useRouterState, type AnyRouter } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { Button, UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import { AppTabs } from "./AppTabs";
import { InfoTooltip } from "./InfoTooltip";
import { MaximizeButton } from "./MaximizeButton";

type PanelTabsProps = ComponentProps<typeof AppTabs> &
  Omit<ComponentProps<"header">, "children"> & {
    /** The router whose history the panel's Back and Forward move through. */
    router: AnyRouter;
    /** Whether the panel is maximized, for Maximize's pressed state and tooltip. */
    maximized: boolean;
    /** Maximize's action; without one there's no Maximize, as where a panel opens over the page. */
    onToggleMaximize?(): void;
    /**
     * The side panels' open/close buttons, each at its own panel's end of the row: the left
     * panel's first, the right panel's last, after Maximize.
     */
    toggles?: { left?: ReactNode; right?: ReactNode };
  };

/**
 * A panel's tab row, the same for any panel: Back and Forward through the panel's own history,
 * its tabs, Tab actions, then Maximize, with a side panel's open/close button at that panel's end.
 * `position` names the panel, so two rows' tabs never share an element ID.
 */
export function PanelTabs({
  router,
  maximized,
  onToggleMaximize,
  toggles,
  position,
  tabs,
  activeTab,
  onTabChange,
  onTabsClose,
  canReopen,
  onTabsReopen,
  focusRequest,
  panelId,
  onTabMove,
  className,
  ...header
}: PanelTabsProps) {
  return (
    <header
      {...header}
      className={cn(
        "border-divider bg-chrome flex h-10 shrink-0 items-stretch border-b",
        className,
      )}
    >
      <div className="flex items-center gap-(--bar-gap) px-(--bar-padding-x)">
        {toggles?.left}
        <HistoryButtons router={router} />
      </div>
      <AppTabs
        position={position}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={onTabChange}
        onTabsClose={onTabsClose}
        canReopen={canReopen}
        onTabsReopen={onTabsReopen}
        focusRequest={focusRequest}
        panelId={panelId}
        onTabMove={onTabMove}
      />
      <div className="flex items-center gap-(--bar-gap) px-(--bar-padding-x)">
        {onToggleMaximize ? (
          <MaximizeButton maximized={maximized} onToggle={onToggleMaximize} />
        ) : null}
        {toggles?.right}
      </div>
    </header>
  );
}

/** Back and Forward through `router`'s history; Back is off at its first step. */
function HistoryButtons({ router }: { router: AnyRouter }) {
  const canGoBack = useRouterState({
    router,
    select: (state) => state.location.state.__TSR_index !== 0,
  });
  return (
    <>
      <InfoTooltip label="Back" description="Go to the previous content location." wrapTrigger>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Go back"
          disabled={!canGoBack}
          onClick={() => router.history.back()}
        >
          <UiIcon icon="ui.navigation.back" />
        </Button>
      </InfoTooltip>
      <InfoTooltip label="Forward" description="Go to the next content location.">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Go forward"
          onClick={() => router.history.forward()}
        >
          <UiIcon icon="ui.navigation.forward" />
        </Button>
      </InfoTooltip>
    </>
  );
}
