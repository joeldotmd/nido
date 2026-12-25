import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NidoRouter } from "@/routes/router";
import { storyWorkspace } from "../../../.storybook/story-router";
import { usePanelRouter } from "./PanelPage";
import { WorkspaceContext } from "./workspace-context";

const nestId = storyWorkspace.nest.id;
const key = `nido.panelHistory.${nestId}.right`;
const folder = "/n/Personal-1/folder/resources-1";
const file = "/n/Personal-1/folder/samples-2";

/** The panel router `usePanelRouter` gives at `href`, in an app whose base is `basepath`. */
async function panelRouter(href: string, basepath = "/"): Promise<NidoRouter> {
  let panel: NidoRouter | null = null;
  function Panel() {
    panel = usePanelRouter("right", href);
    return null;
  }
  const app = createRouter({
    routeTree: createRootRoute({ component: Panel }),
    basepath,
    history: createMemoryHistory({ initialEntries: [`${basepath.replace(/\/$/, "")}/`] }),
  });
  await act(async () => {
    render(
      <WorkspaceContext value={storyWorkspace}>
        <RouterProvider router={app} />
      </WorkspaceContext>,
    );
  });
  if (panel === null) throw new Error("The panel's router didn't start.");
  return panel;
}

const kept = () => JSON.parse(sessionStorage.getItem(key) ?? "null");

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe("a side panel's router", () => {
  it("starts at the tab's address and keeps it, with the app's base, for this window", async () => {
    const router = await panelRouter(folder, "/demo");
    expect(router.history.location.href).toBe(`/demo${folder}`);
    expect(router.latestLocation.href).toBe(folder);
    expect(kept()).toEqual({ entries: [`/demo${folder}`], index: 0 });
  });

  it("keeps each step, and a push drops the steps ahead of it", async () => {
    const router = await panelRouter(folder);
    act(() => router.history.push(file));
    expect(kept()).toEqual({ entries: [folder, file], index: 1 });
    act(() => router.history.back());
    expect(kept()).toEqual({ entries: [folder, file], index: 0 });
    act(() => router.history.push(`${folder}?mode=source`));
    expect(kept()).toEqual({ entries: [folder, `${folder}?mode=source`], index: 1 });
  });

  it("comes back after a reload with its history, so Back still works", async () => {
    sessionStorage.setItem(key, JSON.stringify({ entries: [folder, file], index: 1 }));
    const router = await panelRouter(file);
    expect(router.history.location.href).toBe(file);
    act(() => router.history.back());
    expect(router.history.location.href).toBe(folder);
    expect(kept()).toEqual({ entries: [folder, file], index: 0 });
  });

  it("comes back at its first step after Back and a reload, so Forward still works", async () => {
    sessionStorage.setItem(key, JSON.stringify({ entries: [folder, file], index: 0 }));
    const router = await panelRouter(folder);
    expect(router.history.location.href).toBe(folder);
    expect(router.history.canGoBack()).toBe(false);
    act(() => router.history.forward());
    expect(router.history.location.href).toBe(file);
    expect(kept()).toEqual({ entries: [folder, file], index: 1 });
  });

  it("starts over when its kept history is at another address, or doesn't read", async () => {
    sessionStorage.setItem(key, JSON.stringify({ entries: [folder, file], index: 0 }));
    const moved = await panelRouter(file);
    expect(moved.history.canGoBack()).toBe(false);
    expect(kept()).toEqual({ entries: [file], index: 0 });
    cleanup();

    sessionStorage.setItem(key, JSON.stringify({ entries: [], index: 3 }));
    await panelRouter(file);
    expect(kept()).toEqual({ entries: [file], index: 0 });
  });
});
