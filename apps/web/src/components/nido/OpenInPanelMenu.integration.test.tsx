import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const addressOf = (path: string, kind: string) => {
  const item = demoAnswers.byPath[path];
  return `${nest}/${kind}/${item?.name.replace(/\W+/g, "-")}-${compactId(item?.id ?? "")}`;
};
const samples = addressOf("resources/samples", "d");

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const tabsIn = (name: string) => {
  const row = screen.queryByRole("tablist", { name });
  return row === null
    ? []
    : within(row)
        .queryAllByRole("tab")
        .map((tab) => tab.textContent);
};
const mainTabs = () => tabsIn("Open tabs");

const rightHeading = async (name: string) =>
  within(await screen.findByRole("complementary", { name: "Right panel" })).findByRole("heading", {
    level: 1,
    name,
  });

/** Right-click `element` and choose `panel` from “Open in…”. */
async function openIn(element: HTMLElement, panel: string) {
  fireEvent.contextMenu(element, { clientX: 10, clientY: 10 });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Open in…" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: panel }));
}

describe("Open in…", firstPageTest, () => {
  it("opens an Explorer folder in the right panel without changing the main tab", async () => {
    const router = renderNido(samples);
    await screen.findByRole("tab", { name: "samples" }, firstPage);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    await openIn(await within(explorer).findByRole("button", { name: "inbox" }), "Right panel");
    await waitFor(() => expect(tabsIn("Open tabs in the right panel")).toEqual(["inbox"]));
    expect(await rightHeading("inbox")).toBeVisible();
    expect(router.state.location.pathname).toBe(samples);
    expect(mainTabs()).toEqual(["samples"]);
  });

  it("reuses the same tab when the breadcrumb and the Nest picker open the Nest in different panels", async () => {
    const router = renderNido(samples);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" }, firstPage);
    await openIn(await within(crumbs).findByRole("link", { name: "Personal" }), "Right panel");
    await waitFor(() => expect(tabsIn("Open tabs in the right panel")).toEqual(["Personal"]));
    expect(await rightHeading("Personal")).toBeVisible();
    expect(router.state.location.pathname).toBe(samples);

    await openIn(screen.getByRole("button", { name: "Choose Nest, Personal open" }), "Main panel");
    await waitFor(() => expect(router.state.location.pathname).toBe(nest));
    expect(mainTabs()).toEqual(["samples", "Personal"]);
    expect(tabsIn("Open tabs in the right panel")).toEqual([]);
  });

  it("lists the Nests and marks the current one when you click the Nest picker", async () => {
    renderNido(samples);
    const picker = await screen.findByRole(
      "button",
      { name: "Choose Nest, Personal open" },
      firstPage,
    );
    fireEvent.click(picker);
    const open = await screen.findByRole("menuitem", { name: "Personal" });
    expect(open).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("menuitem", { name: "Open in…" })).toBeNull();
  });

  it("opens the Nest in the right panel when the app runs under /demo", async () => {
    renderNido(`/demo${samples}`, undefined, "/demo");
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" }, firstPage);
    await openIn(await within(crumbs).findByRole("link", { name: "Personal" }), "Right panel");
    expect(await rightHeading("Personal")).toBeVisible();
  });

  it("moves the existing folder tab when a breadcrumb opens it in another panel", async () => {
    const router = renderNido(addressOf("resources", "d"));
    await screen.findByRole("tab", { name: "resources" }, firstPage);
    const list = await screen.findByRole("link", { name: "samples" });
    fireEvent(list, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    await waitFor(() => expect(router.state.location.pathname).toBe(samples));
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    await openIn(await within(crumbs).findByRole("link", { name: "resources" }), "Right panel");
    await waitFor(() => expect(tabsIn("Open tabs in the right panel")).toEqual(["resources"]));
    expect(mainTabs()).toEqual(["samples"]);
  });

  /**
   * Save tabs for “resources” and “samples”, then reload “samples” with the left panel closed so
   * Explorer won’t load the folder list.
   */
  async function reloadWithoutExplorer() {
    const router = renderNido(addressOf("resources", "d"));
    await screen.findByRole("tab", { name: "resources" }, firstPage);
    fireEvent(
      await screen.findByRole("link", { name: "samples" }),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe(samples));
    await waitFor(() => expect(mainTabs()).toEqual(["resources", "samples"]));
    fireEvent.click(screen.getByRole("button", { name: "Close left panel" }));
    await screen.findByRole("button", { name: "Open left panel" });
    cleanup();
    renderNido(samples);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" }, firstPage);
    expect(screen.queryByRole("navigation", { name: "Explorer" })).toBeNull();
    return within(crumbs).findByRole("link", { name: "resources" });
  }

  it("moves the parent folder tab from the breadcrumbs after a reload with Explorer closed", async () => {
    await openIn(await reloadWithoutExplorer(), "Right panel");
    await waitFor(() => expect(tabsIn("Open tabs in the right panel")).toEqual(["resources"]));
    expect(await rightHeading("resources")).toBeVisible();
    expect(mainTabs()).toEqual(["samples"]);
  });

  it("restores the layout to show the right panel when the main panel is maximized", async () => {
    renderNido(samples);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" }, firstPage);
    fireEvent.keyDown(window, { code: "Backslash", ctrlKey: true });
    const isMaximized = () =>
      screen
        .getAllByRole("button", { name: "Maximize" })
        .some((button) => button.getAttribute("aria-pressed") === "true");
    await waitFor(() => expect(isMaximized()).toBe(true));
    await openIn(await within(crumbs).findByRole("link", { name: "Personal" }), "Right panel");
    expect(await rightHeading("Personal")).toBeVisible();
    expect(isMaximized()).toBe(false);
  });
});

describe("the old /pages address", firstPageTest, () => {
  it("redirects to the top of the Nest and opens its tab", async () => {
    const router = renderNido(`${nest}/pages`);
    await screen.findByRole("heading", { level: 1, name: "Personal" }, firstPage);
    await waitFor(() => expect(mainTabs()).toEqual(["Personal"]));
    expect(router.state.location.pathname).toBe(nest);
  });
});
