import { compactId } from "@nido/core/addresses";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

const pages = `/n/Personal-${compactId(demoAnswers.nest.id)}/pages`;

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("the Pages view", firstPageTest, () => {
  it("lists a Nido Page by its title and a plain Markdown file by its file name", async () => {
    renderNido(pages);
    const areas = await screen.findByRole("region", { name: "areas" }, firstPage);
    const names = () =>
      within(areas)
        .getAllByRole("link")
        .map((link) => link.textContent);
    // `health` and `notes`, as their titles.
    expect(names()).toEqual(["Health", "Notes"]);
    expect(
      within(areas).getByRole("button", { name: "More actions for Health" }),
    ).toBeInTheDocument();
    const app = screen.getByRole("region", { name: "code/app" });
    expect(within(app).getByRole("link", { name: "README.md" })).toBeInTheDocument();
  });
});
