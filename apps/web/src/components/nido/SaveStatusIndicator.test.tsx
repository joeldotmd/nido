import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SaveStatus } from "./save-queue";
import { SaveStatusIndicator } from "./SaveStatusIndicator";

afterEach(cleanup);

/** Shows each status in turn and gives what screen readers were told after each. */
function announcements(statuses: SaveStatus[]): string[] {
  const { rerender } = render(<SaveStatusIndicator status={statuses[0]!} />);
  const said = [screen.getByRole("status").textContent ?? ""];
  for (const status of statuses.slice(1)) {
    rerender(<SaveStatusIndicator status={status} />);
    said.push(screen.getByRole("status").textContent ?? "");
  }
  return said;
}

describe("SaveStatusIndicator", () => {
  it("announces nothing while saving goes through as you type", () => {
    expect(announcements(["saved", "saving", "saved", "saving", "saved"])).toEqual([
      "",
      "",
      "",
      "",
      "",
    ]);
  });

  it('announces "Not saved", then only the "Saved" that ends it', () => {
    // The queue's own order: "Not saved" holds through failed retries and goes straight to "Saved".
    expect(announcements(["saved", "saving", "not-saved", "saved", "saving", "saved"])).toEqual([
      "",
      "",
      "Not saved",
      "Saved",
      "",
      "",
    ]);
  });

  it('announces the "Saved" that ends a failure the view came back to', () => {
    expect(announcements(["not-saved", "saving", "saved"])).toEqual(["", "", "Saved"]);
  });

  it("keeps the word readable, once, whether or not it's announced", () => {
    const { rerender } = render(<SaveStatusIndicator status="saving" />);
    expect(screen.getByText("Saving")).not.toHaveAttribute("aria-hidden");

    rerender(<SaveStatusIndicator status="not-saved" />);
    const shown = screen.getAllByText("Not saved");
    expect(shown).toHaveLength(2);
    expect(shown.filter((word) => word.getAttribute("aria-hidden") !== "true")).toEqual([
      screen.getByRole("status"),
    ]);
  });
});
