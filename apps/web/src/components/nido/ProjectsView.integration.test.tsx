import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { renderNido } from "@/test/render-nido";

const projects = `/n/Personal-${compactId(demoAnswers.nest.id)}/projects`;
const toggleHidden = () => fireEvent.keyDown(window, { key: "h", ctrlKey: true });

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Projects", () => {
  it("keeps hidden projects in a collapsed group at the bottom", async () => {
    renderNido(projects);
    expect(await screen.findByRole("link", { name: "General Project" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Software Project" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Old Project" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Hidden projects (1)" }));
    const old = await screen.findByRole("link", { name: "Old Project" });
    expect(old.closest("[data-hidden]")).not.toBeNull();
  });

  it("lists hidden projects in place while hidden files show", async () => {
    renderNido(projects);
    await screen.findByRole("link", { name: "General Project" });
    toggleHidden();
    try {
      const old = await screen.findByRole("link", { name: "Old Project" });
      expect(old.closest("tr")).toHaveAttribute("data-hidden");
      expect(screen.queryByRole("button", { name: /Hidden projects/ })).toBeNull();
      const names = within(screen.getByRole("table"))
        .getAllByRole("link")
        .map((link) => link.textContent);
      // Each by its title, `general-project` as "General Project".
      expect(names).toEqual(demoAnswers.projects.withHidden.items.map((item) => item.title));
    } finally {
      toggleHidden();
      await waitFor(() => expect(localStorage.getItem("nido.showHidden")).toBe("false"));
    }
  });

  it("lists projects in a browser without ResizeObserver", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    renderNido(projects);
    expect(await screen.findByRole("link", { name: "General Project" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Software Project" })).toBeInTheDocument();
  });
});
