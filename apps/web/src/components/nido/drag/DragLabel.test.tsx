import type { ItemSummary } from "@nido/core/content-contract";
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { pageSummary } from "@/test/page-summary";
import { ItemIcon } from "../ItemIcon";
import { DragLabel } from "./DragLabel";

it("shows a dragged Collection with its first view's icon", () => {
  const collection: ItemSummary = {
    ...pageSummary("projects/Tasks", true),
    collectionLayout: "board",
  };
  const { container } = render(<ItemIcon kind="page" name={collection.name} layout="board" />);
  render(<DragLabel ref={null} items={[collection]} titled />);
  const label = document.querySelector("[data-drag-label]");
  const picture = container.querySelector("svg")?.innerHTML;
  expect(picture).toBeTruthy();
  expect(label?.querySelector("svg")?.innerHTML).toBe(picture);
});

it("counts several dragged items instead of naming one", () => {
  render(<DragLabel ref={null} items={[pageSummary("a", true), pageSummary("b", true)]} titled />);
  expect(document.querySelector("[data-drag-label]")?.textContent).toBe("2 items");
});
