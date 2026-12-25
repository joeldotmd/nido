import type { TransferProgressReport } from "@nido/core/move-review";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MoveProgress } from "./MoveProgress";

const progress: TransferProgressReport = {
  stage: "updating-links",
  entries: { total: 1, copied: 1, removed: 1 },
  linkFiles: { total: 132, done: 40 },
};

describe("MoveProgress", () => {
  it("shows the step's line and how far the move is", () => {
    render(<MoveProgress progress={progress} label="Rename" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("66");
    expect(screen.getByText("Updating links: 40 of 132 files")).toBeDefined();
  });

  it("shows a step it doesn't know as running, with no amount and no line", () => {
    const unknown = { ...progress, stage: "reindexing" } as unknown as TransferProgressReport;
    render(<MoveProgress progress={unknown} label="Rename" />);
    const bar = screen.getByRole("progressbar");
    expect(bar.hasAttribute("aria-valuenow")).toBe(false);
    expect(bar.hasAttribute("aria-valuetext")).toBe(false);
    expect(screen.queryByText(/of \d/)).toBeNull();
    expect(screen.queryByText(/safe to close/)).toBeNull();
  });
});
