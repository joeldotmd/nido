import type { NestSummary } from "@nido/core/content-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { TooltipProvider } from "@nido/ui";
import { createNidoQueryClient } from "@/api/query-client";
import { demoAnswers } from "@/demo/demo-answers";
import { AppTabs } from "./AppTabs";
import { Breadcrumbs } from "./Breadcrumbs";
import { DetailsViewHeader } from "./DetailsView";
import { WorkspaceContext, type WorkspaceTab } from "./workspace-context";

afterEach(cleanup);

const custom: NestSummary = { ...demoAnswers.nest, icon: { library: "solar", name: "star" } };

function inNest(nest: NestSummary, children: ReactNode) {
  const workspace = {
    nest,
    nestParam: "Personal",
    showTab: () => undefined,
    showNoTab: () => undefined,
    beginOpen: () => undefined,
    tabAddress: () => null,
    tabFor: () => null,
    canReopenTabs: false,
    reopenTabs: () => undefined,
    revealFolders: () => undefined,
    revealInExplorer: () => undefined,
    closeTabsWhere: () => undefined,
    explorerFolder: () => null,
    openTabs: () => [],
    showDetails: () => undefined,
  };
  // The Details panel reads the item's current answer.
  return render(
    <QueryClientProvider client={createNidoQueryClient()}>
      <TooltipProvider>
        <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const tab = (path: string, label: string): WorkspaceTab => ({
  id: path,
  key: path,
  label,
  kind: "container",
  path,
  href: "/",
});

/** The classes of the one icon in `element`. The Nest's top item never shows a folder image. */
function iconClasses(element: HTMLElement): string {
  expect(element.querySelector("img")).toBeNull();
  const icons = element.querySelectorAll("svg");
  expect(icons).toHaveLength(1);
  return icons[0]!.getAttribute("class") ?? "";
}

function showTabs(nest: NestSummary, activeTab: string) {
  inNest(
    nest,
    <AppTabs
      tabs={[tab(".", "Personal"), tab("areas", "areas")]}
      activeTab={activeTab}
      onTabChange={() => undefined}
      onTabsClose={() => null}
      canReopen={false}
      onTabsReopen={() => null}
      panelId="panel"
    />,
  );
}

describe("the Nest's top item", () => {
  it("shows the Nest role's icon in its tab, not a folder icon for its name", () => {
    showTabs(demoAnswers.nest, "areas");
    expect(iconClasses(screen.getByRole("tab", { name: "Personal" }))).toMatch(/solar-home-/);
    // Other folders keep the file-icon theme's folder.
    expect(screen.getByRole("tab", { name: "areas" }).querySelector("img")).not.toBeNull();
  });

  it("shows the Nest's own icon in its tab", () => {
    showTabs(custom, "areas");
    expect(iconClasses(screen.getByRole("tab", { name: "Personal" }))).toMatch(/solar-star-/);
  });

  it("keeps its tab's icon an outline when the tab is selected", () => {
    showTabs(demoAnswers.nest, ".");
    expect(iconClasses(screen.getByRole("tab", { name: "Personal" }))).toMatch(/solar-home-linear/);
  });

  it("shows the Nest role's icon in its breadcrumb", () => {
    inNest(demoAnswers.nest, <Breadcrumbs items={[{ label: "Personal" }]} />);
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(iconClasses(crumb)).toMatch(/solar-home-/);
  });

  it("shows the Nest's own icon in its breadcrumb", () => {
    inNest(custom, <Breadcrumbs items={[{ label: "Personal" }]} />);
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(iconClasses(crumb)).toMatch(/solar-star-/);
  });

  it("shows the Nest's own icon in its Details header", () => {
    inNest(custom, <DetailsViewHeader item={demoItem(".")} nestName="Personal" />);
    expect(iconClasses(screen.getByRole("heading", { name: "Personal" }))).toMatch(/solar-star-/);
  });
});
