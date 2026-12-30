import type { Meta, StoryObj } from "@storybook/react-vite";
import { useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { itemParams } from "@/routes/item-address";
import { demoItem } from "../../../.storybook/demo-items";
import { demoNestParam, StoryRouter, storyWorkspace } from "../../../.storybook/story-router";
import { PanelPage, usePanelRouter } from "./PanelPage";
import { WorkspaceContext, type WorkspaceTab } from "./workspace-context";

/**
 * Keep the browser on Projects so a panel that reads the browser’s address will show the wrong page.
 */
const browserAddress = `/n/${demoNestParam}/projects`;

/** A tab on the demo Nest's item at `path`, a Page or a folder, at its own address. */
function tabOn(path: string): WorkspaceTab {
  const item = demoItem(path);
  if (item.id === null) throw new Error(`The demo item at ${path} has no ID.`);
  const { nest, kind, titleId } = itemParams(demoNestParam, { ...item, id: item.id });
  return {
    id: `panel-${path}`,
    key: item.id,
    label: item.name,
    kind: item.kind === "page" ? "page" : "container",
    path,
    href: `/n/${nest}/${kind}/${titleId}`,
  };
}

/**
 * A test panel that draws `first`'s page from its own address, beside the browser's address, the
 * tab's address and the panel's Back and Forward. `other` is a tab another panel holds, and "Shown
 * elsewhere" names it once it shows there instead.
 */
function TestPanel({ first, other }: { first: WorkspaceTab; other: WorkspaceTab | null }) {
  const [tab, setTab] = useState(first);
  const [elsewhere, setElsewhere] = useState("");
  const router = usePanelRouter("right", first.href);
  const browser = useLocation();
  return (
    <div className="flex h-[36rem] flex-col gap-2 p-2">
      <p>
        Browser: <output aria-label="Browser address">{browser.href}</output>
      </p>
      <p>
        Tab: <output aria-label="Tab address">{tab.href}</output>
      </p>
      <p>
        Shown elsewhere: <output aria-label="Shown elsewhere">{elsewhere}</output>
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={() => router.history.back()}>
          Panel back
        </button>
        <button type="button" onClick={() => router.history.forward()}>
          Panel forward
        </button>
      </div>
      <section aria-label="Test panel" className="flex min-h-0 flex-1 flex-col border">
        <PanelPage
          router={router}
          tab={tab}
          onTabChange={setTab}
          onOtherTab={(match) => {
            if (!other || !match(other)) return false;
            setElsewhere(other.label);
            return true;
          }}
        />
      </section>
    </div>
  );
}

function PanelPageStory({ path, heldElsewhere }: { path: string; heldElsewhere?: string }) {
  return (
    <StoryRouter address={browserAddress}>
      <WorkspaceContext value={storyWorkspace}>
        <TestPanel
          first={tabOn(path)}
          other={heldElsewhere === undefined ? null : { ...tabOn(heldElsewhere), id: "other" }}
        />
      </WorkspaceContext>
    </StoryRouter>
  );
}

const meta = {
  title: "Nido/PanelPage",
  component: PanelPageStory,
  parameters: {
    layout: "fullscreen",
    docs: {
      description: {
        component:
          "A tab's page drawn in a side panel from the tab's own address, not the browser's. The panel has a router of its own over the app's routes: a link followed in it, a new mode, Back and Forward move only the panel and its tab, and the browser's address stays where it is. The panel's history is kept for the window, so Back works after a reload.",
      },
    },
  },
  args: { path: "resources/syntax-tour" },
  beforeEach: () => {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("nido.panelHistory.")) sessionStorage.removeItem(key);
    }
  },
} satisfies Meta<typeof PanelPageStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const loaded = { timeout: 15_000 };

const panelOf = (root: HTMLElement) => within(root).getByRole("region", { name: "Test panel" });
const addressOf = (root: HTMLElement, name: "Browser address" | "Tab address") =>
  within(root).getByRole("status", { name });

/** A Page in the panel, and a new mode there changes only its tab's address. */
export const DrawsAPage: Story = {
  play: async ({ canvasElement }) => {
    const panel = within(panelOf(canvasElement));
    await expect(await panel.findByRole("heading", { name: "Syntax Tour" }, loaded)).toBeVisible();
    await expect(addressOf(canvasElement, "Browser address")).toHaveTextContent(browserAddress);
    // Only the page: the workspace shell around it is the app's, not drawn again in the panel.
    await expect(panel.queryByRole("tablist", { name: "Open tabs" })).toBeNull();
    await expect(panel.queryByRole("complementary", { name: "Left panel" })).toBeNull();

    await userEvent.click(panel.getByRole("combobox", { name: "Mode" }));
    await userEvent.click(await screen.findByRole("option", { name: "Source" }));
    await waitFor(() =>
      expect(addressOf(canvasElement, "Tab address")).toHaveTextContent("mode=source"),
    );
    await expect(addressOf(canvasElement, "Browser address")).toHaveTextContent(browserAddress);
  },
};

/**
 * A folder in the panel. Opening an item from it moves the panel to the item, and the panel's Back
 * returns to the folder, while the browser's address stays on Projects.
 */
export const DrawsAFolderAndGoesBack: Story = {
  args: { path: "resources" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = within(panelOf(canvasElement));
    await expect(await panel.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    const folderAddress = tabOn("resources").href;

    await userEvent.click(await panel.findByRole("link", { name: /samples/ }, loaded));
    await expect(await panel.findByRole("heading", { name: "samples" }, loaded)).toBeVisible();
    await waitFor(() =>
      expect(addressOf(canvasElement, "Tab address")).not.toHaveTextContent(folderAddress),
    );
    await expect(addressOf(canvasElement, "Browser address")).toHaveTextContent(browserAddress);

    await userEvent.click(canvas.getByRole("button", { name: "Panel back" }));
    await expect(await panel.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    await waitFor(() =>
      expect(addressOf(canvasElement, "Tab address")).toHaveTextContent(folderAddress),
    );
    await expect(addressOf(canvasElement, "Browser address")).toHaveTextContent(browserAddress);

    // The panel's history is kept for the window: Forward is still there.
    const kept = Object.entries(sessionStorage).find(([key]) =>
      key.startsWith("nido.panelHistory."),
    );
    await expect(JSON.parse(kept?.[1] ?? "null")).toMatchObject({ index: 0 });
    await expect(JSON.parse(kept?.[1] ?? "null").entries).toHaveLength(2);
  },
};

/**
 * A link to an item another tab holds shows that tab where it is. The panel and its tab stay on the
 * folder, so the item is never drawn twice.
 */
export const ShowsAnotherTabsItemThere: Story = {
  args: { path: "resources", heldElsewhere: "resources/samples" },
  play: async ({ canvasElement }) => {
    const panel = within(panelOf(canvasElement));
    await expect(await panel.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    const folderAddress = tabOn("resources").href;

    await userEvent.click(await panel.findByRole("link", { name: /samples/ }, loaded));
    await waitFor(() =>
      expect(
        within(canvasElement).getByRole("status", { name: "Shown elsewhere" }),
      ).toHaveTextContent("samples"),
    );
    await expect(await panel.findByRole("heading", { name: "resources" }, loaded)).toBeVisible();
    await expect(panel.queryByRole("heading", { name: "samples" })).toBeNull();
    await expect(addressOf(canvasElement, "Tab address")).toHaveTextContent(folderAddress);
    await expect(addressOf(canvasElement, "Browser address")).toHaveTextContent(browserAddress);
  },
};
