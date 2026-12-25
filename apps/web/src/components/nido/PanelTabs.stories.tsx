import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useRouterState,
} from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { withWorkspace } from "../../../.storybook/story-router";
import { PanelTabs } from "./PanelTabs";
import { PanelToggle } from "./PanelToggle";
import type { PanelPosition, WorkspaceTab } from "./workspace-context";

/** The page a panel's router shows: just its address, so a story can tell the panels apart. */
function AddressPage() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return <output aria-label="Page address">{pathname}</output>;
}

const rootRoute = createRootRoute({ component: AddressPage });
const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "$" }),
]);

const tabAt = (name: string): WorkspaceTab => ({
  id: name,
  key: name,
  label: name,
  kind: "page",
  path: name,
  href: `/${name}`,
});

/**
 * A panel with its own router on memory history, its tab row, and its page: the shown tab is the
 * one at the router's address, and showing a tab goes to its address in this panel's history only.
 */
function Panel({
  position,
  names,
  toggles,
}: {
  position: PanelPosition;
  names: string[];
  toggles?: { left?: ReactNode; right?: ReactNode };
}) {
  const [router] = useState(() =>
    createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: [`/${names[0]}`] }),
    }),
  );
  const [tabs, setTabs] = useState(() => names.map(tabAt));
  const [maximized, setMaximized] = useState(false);
  const pathname = useRouterState({ router, select: (state) => state.location.pathname });
  const panelId = `story-${position}-tabpanel`;
  return (
    <section aria-label={`${position} panel`} className="border-divider w-[560px] border">
      <PanelTabs
        position={position}
        router={router}
        tabs={tabs}
        activeTab={tabs.find((tab) => tab.href === pathname)?.key ?? null}
        onTabChange={(tab) => void router.navigate({ href: tab.href })}
        onTabsClose={(closing) => {
          setTabs((open) => open.filter((tab) => !closing.includes(tab)));
          return { next: null };
        }}
        canReopen={false}
        onTabsReopen={() => null}
        panelId={panelId}
        maximized={maximized}
        onToggleMaximize={() => setMaximized((was) => !was)}
        toggles={toggles}
      />
      <div id={panelId} role="tabpanel" className="p-2">
        <RouterProvider router={router} />
      </div>
    </section>
  );
}

const meta = {
  title: "Nido/PanelTabs",
  tags: ["autodocs"],
  decorators: [withWorkspace],
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "A panel's tab row, the same for any panel: Back and Forward through the panel's own history, its tabs (AppTabs), Tab actions, then Maximize. A side panel's open/close button sits at that panel's end of the row: the left panel's first, the right panel's last. In the main panel those are the openers, shown while their panel is closed; Open left panel gets focus back when the left panel's overlay closes, and its tooltip opens then only for keyboard focus. Back is off at the first step of the panel's history. Each row's tabs have their own element IDs and list name, so two panels' rows never clash.",
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The main panel's row as the shell draws it, with both side panels closed. */
export const MainPanel: Story = {
  render: () => (
    <Panel
      position="main"
      names={["Personal", "notes", "samples"]}
      toggles={{
        left: <PanelToggle position="left" action="open" onClick={fn()} />,
        right: <PanelToggle position="right" action="open" onClick={fn()} />,
      }}
    />
  ),
  play: async ({ canvasElement }) => {
    const row = within(canvasElement).getByRole("banner");
    const order = within(row)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"))
      .filter((name) => name !== null);
    await expect(order).toEqual([
      "Open left panel",
      "Go back",
      "Go forward",
      "Tab actions",
      "Maximize",
      "Open right panel",
    ]);
    await expect(within(row).getByRole("tablist", { name: "Open tabs" })).toBeVisible();
    await expect(within(row).getByRole("button", { name: "Go back" })).toBeDisabled();
  },
};

/**
 * Keyboard focus shows the left opener's tooltip. Focus put back after a tap or a click doesn't;
 * story events aren't real clicks, so the journeys check that (`browse.e2e.ts`).
 */
export const OpenerKeyboardFocus: Story = {
  render: () => (
    <Panel
      position="main"
      names={["Personal"]}
      toggles={{ left: <PanelToggle position="left" action="open" onClick={fn()} /> }}
    />
  ),
  play: async ({ canvasElement }) => {
    const opener = within(canvasElement).getByRole("button", { name: "Open left panel" });
    await userEvent.tab();
    await expect(opener).toHaveFocus();
    await waitFor(() => expect(screen.getByRole("tooltip")).toHaveTextContent("Open left panel"));
  },
};

/** Two panels' rows: each lists its own tabs, and Back and Forward move only its own history. */
export const TwoPanelsKeptApart: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <Panel position="main" names={["alpha", "beta"]} />
      <Panel
        position="right"
        names={["gamma", "delta"]}
        toggles={{ right: <PanelToggle position="right" action="close" onClick={fn()} /> }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const main = within(canvas.getByRole("region", { name: "main panel" }));
    const right = within(canvas.getByRole("region", { name: "right panel" }));
    const address = (panel: typeof main) => panel.getByRole("status", { name: "Page address" });

    const mainTabs = main.getByRole("tablist", { name: "Open tabs" });
    const rightTabs = right.getByRole("tablist", { name: "Open tabs in the right panel" });
    await expect(
      within(mainTabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["alpha", "beta"]);
    await expect(
      within(rightTabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["gamma", "delta"]);
    // Each tab's element ID is its own, so each panel's tab panel names its own tab.
    const ids = canvas.getAllByRole("tab").map((tab) => tab.id);
    await expect(new Set(ids).size).toBe(ids.length);

    await userEvent.click(main.getByRole("tab", { name: "beta" }));
    await waitFor(() => expect(address(main)).toHaveTextContent("/beta"));
    await expect(main.getByRole("tab", { name: "beta" })).toHaveAttribute("aria-selected", "true");
    await expect(main.getByRole("button", { name: "Go back" })).toBeEnabled();
    await expect(address(right)).toHaveTextContent("/gamma");
    await expect(right.getByRole("button", { name: "Go back" })).toBeDisabled();

    await userEvent.click(right.getByRole("tab", { name: "delta" }));
    await waitFor(() => expect(address(right)).toHaveTextContent("/delta"));
    await userEvent.click(main.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(address(main)).toHaveTextContent("/alpha"));
    await expect(main.getByRole("button", { name: "Go back" })).toBeDisabled();
    await expect(address(right)).toHaveTextContent("/delta");
    await expect(right.getByRole("tab", { name: "delta" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await userEvent.click(right.getByRole("button", { name: "Go back" }));
    await waitFor(() => expect(address(right)).toHaveTextContent("/gamma"));
    await userEvent.click(main.getByRole("button", { name: "Go forward" }));
    await waitFor(() => expect(address(main)).toHaveTextContent("/beta"));
    await expect(address(right)).toHaveTextContent("/gamma");
  },
};
