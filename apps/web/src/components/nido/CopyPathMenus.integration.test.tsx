import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { renderNido } from "@/test/render-nido";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const { rootPath } = demoAnswers.nest;
const projects = `${nest}/d/projects-${compactId(demoAnswers.byPath.projects?.id ?? "")}`;

/** The row button `name` in the sidebar list `list`. */
const listRow = async (name: string, list = "Explorer") =>
  within(await screen.findByRole("navigation", { name: list })).findByRole("button", { name });

/** Shows the activity bar's context `name`. */
async function showContext(name: string) {
  fireEvent.click(
    within(await screen.findByRole("tablist", { name: "Left panel views" })).getByRole("tab", {
      name,
    }),
  );
}

/** Right-clicks `target` and gives the menu that opens. */
async function rightClick(target: HTMLElement) {
  fireEvent.contextMenu(target, { clientX: 10, clientY: 10 });
  return screen.findByRole("menu");
}

/** Picks `name` in the open menu and waits until the menu has gone. */
async function pick(name: string) {
  fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
}

let writeText = vi.fn((_text: string) => Promise.resolve());

beforeEach(() => {
  stubElementSize();
  writeText = vi.fn((_text: string) => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("Copy path and Copy full path in the item menus", () => {
  it("copy a file's path from its Explorer row's right-click menu", async () => {
    renderNido(nest);
    fireEvent.click(await listRow("inbox contents"));
    const note = await listRow("quick-note.md");
    await rightClick(note);
    await pick("Copy path");
    expect(writeText).toHaveBeenLastCalledWith("inbox/quick-note.md");
    await rightClick(note);
    await pick("Copy full path");
    expect(writeText).toHaveBeenLastCalledWith(`${rootPath}/inbox/quick-note.md`);
  });

  it("copy a Page's path from its Pages sidebar row", async () => {
    renderNido(nest);
    await showContext("Pages");
    fireEvent.click(await listRow("areas contents", "Pages"));
    await rightClick(await listRow("Health", "Pages"));
    await pick("Copy path");
    expect(writeText).toHaveBeenLastCalledWith("areas/health");
  });

  it("copy a Project's full path from its Projects sidebar row", async () => {
    renderNido(nest);
    await showContext("Projects");
    await rightClick(await listRow("General Project", "Projects"));
    await pick("Copy full path");
    expect(writeText).toHaveBeenLastCalledWith(`${rootPath}/projects/general-project`);
  });

  it("copy a card's path from its More actions in Contents", async () => {
    renderNido(projects);
    fireEvent.click(
      await screen.findByRole("button", { name: "More actions for general-project" }),
    );
    await screen.findByRole("menu");
    await pick("Copy path");
    expect(writeText).toHaveBeenLastCalledWith("projects/general-project");
  });

  it("show in a row's long-press menu on a touch screen", async () => {
    renderNido(nest);
    const inbox = await listRow("inbox");
    inbox.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
    const menu = within(await screen.findByRole("menu", {}, { timeout: 3000 }));
    fireEvent.click(menu.getByRole("menuitem", { name: "Copy path" }));
    expect(writeText).toHaveBeenLastCalledWith("inbox");
  });
});
