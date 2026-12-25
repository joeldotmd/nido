import { nestSegment } from "@nido/core/addresses";
import type { Decorator } from "@storybook/react-vite";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { createContext, useContext, useState, type ReactNode } from "react";
import { WorkspaceContext, type WorkspaceContextValue } from "@/components/nido/workspace-context";
import { demoAnswers } from "@/demo/demo-answers";
import { createNidoRouter } from "@/routes/router";

const StoryContent = createContext<ReactNode>(null);

/**
 * Rethrows, so the router's error screen can't hide a story whose page throws. A page that throws
 * only after the story has drawn fails the run as an unhandled error.
 */
function Rethrow({ error }: ErrorComponentProps): never {
  throw error;
}

/** Router options that let a page's error reach the story: no route and no router catches it. */
const rethrowErrors = { defaultErrorComponent: Rethrow, disableGlobalCatchBoundary: true };

/**
 * A router for a story's links and navigation, without the app's pages: every address shows the
 * story. `previous` gives it a page to go back to.
 */
export function StoryRouter({
  address,
  previous,
  children,
}: {
  address: string;
  previous?: string;
  children: ReactNode;
}) {
  const [router] = useState(() => {
    const root = createRootRoute({ component: () => useContext(StoryContent) });
    const anyAddress = createRoute({ getParentRoute: () => root, path: "$" });
    return createRouter({
      routeTree: root.addChildren([anyAddress]),
      ...rethrowErrors,
      history: createMemoryHistory({
        initialEntries: previous ? [previous, address] : [address],
      }),
    });
  });
  return (
    <StoryContent value={children}>
      <RouterProvider router={router} />
    </StoryContent>
  );
}

/** The demo Nest's address segment. */
export const demoNestParam = nestSegment(demoAnswers.nest.displayName, demoAnswers.nest.id);

/** The whole app at `address`, such as `/n/<demoNestParam>`, reading the demo answers. */
export function NidoAppStory({ address }: { address: string }) {
  const [router] = useState(() => {
    const app = createNidoRouter({ history: createMemoryHistory({ initialEntries: [address] }) });
    app.update({ ...app.options, ...rethrowErrors });
    return app;
  });
  return <RouterProvider router={router} />;
}

/** The demo Nest's workspace, as `withWorkspace` gives it. */
export const storyWorkspace: WorkspaceContextValue = {
  nest: demoAnswers.nest,
  nestParam: demoNestParam,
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
  showDetails: () => undefined,
  explorerFolder: () => null,
  openTabs: () => [],
};

/** Puts a story inside the demo Nest's workspace, for parts of a page that read it. */
export const withWorkspace: Decorator = (Story) => (
  <WorkspaceContext value={storyWorkspace}>
    <Story />
  </WorkspaceContext>
);
