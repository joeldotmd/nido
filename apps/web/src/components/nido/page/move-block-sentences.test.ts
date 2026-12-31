import type { MoveBlocksAnswer } from "@nido/core/content-contract";
import { describe, expect, it } from "vitest";
import { demoItem } from "../../../../.storybook/demo-items";
import { addedToPage, becomesPage, notMoved, notUndone, placeName } from "./move-block-sentences";

describe("Move to messages", () => {
  it("prefers the title and drops the Markdown extension when using a page filename", () => {
    expect(placeName(demoItem("resources/manual-page"), "Personal")).toBe("Manual Page");
    expect(placeName(demoItem("inbox/quick-note.md"), "Personal")).toBe("quick-note");
    expect(placeName(demoItem("resources"), "Personal")).toBe("resources");
    expect(placeName(undefined, "Personal")).toBe("Personal");
  });

  it("previews an append to a page or the creation of a new page", () => {
    expect(addedToPage("Trip to Lisbon")).toBe(
      "This block will be added to the end of “Trip to Lisbon”.",
    );
    expect(becomesPage("Book the hotel", "Tasks")).toBe(
      "This block will become a new page titled “Book the hotel” in “Tasks”.",
    );
    expect(becomesPage(null, "Tasks")).toContain("titled “Untitled” in");
  });

  it("explains why undo failed", () => {
    expect(notUndone({ code: "changed" })).toEqual({
      title: "A page changed.",
      details: ["The move can't be undone."],
    });
    expect(notUndone({ code: "deleted" })).toEqual({
      title: "Saved text cleared.",
      details: ["Undo needs the saved text to restore the page."],
    });
    expect(notUndone({ code: "too-old" })).toEqual({
      title: "Undo period expired.",
      details: ["Block moves can be undone for up to 7 days."],
    });
    expect(notUndone({ code: "refused" })).toEqual({ title: "Move not undone.", details: [] });
  });

  it.each<[MoveBlocksAnswer, string, string[]]>([
    [{ status: "source-changed" }, "Page changed.", ["The block couldn't be moved."]],
    [{ status: "no-such-blocks" }, "Page changed.", ["The block couldn't be moved."]],
    [{ status: "cant-remove" }, "Can't safely remove block.", []],
    [{ status: "same-page" }, "Block already on this page.", []],
    [{ status: "cant-add" }, "Can't safely add block.", ["Destination: End of “Lisbon”"]],
    [{ status: "changed-again", page: "source" }, "Page keeps changing.", ["Page: “Plan”"]],
    [{ status: "changed-again", page: "target" }, "Page keeps changing.", ["Page: “Lisbon”"]],
    [{ status: "read-only", page: "source" }, "Page is read-only.", ["Page: “Plan”"]],
    [{ status: "read-only", page: "target" }, "Page is read-only.", ["Page: “Lisbon”"]],
    [{ status: "not-permitted", page: "source" }, "Permission denied.", ["Page: “Plan”"]],
    [{ status: "not-permitted", page: "target" }, "Permission denied.", ["Page: “Lisbon”"]],
  ])("keeps the reason for a failed move separate from the details", (answer, title, details) => {
    expect(notMoved(answer, "Plan", { name: "Lisbon", asNewPage: false })).toEqual({
      title,
      details,
    });
  });

  it("uses “Destination” for a folder, Collection or Nest root and “Page” for the source", () => {
    const tasks = { name: "Tasks", asNewPage: true };
    const details = ["Destination: “Tasks”"];
    const reason = (status: "changed-again" | "read-only" | "not-permitted") =>
      notMoved({ status, page: "target" }, "Plan", tasks);
    expect(reason("changed-again")).toEqual({ title: "Destination keeps changing.", details });
    expect(reason("read-only")).toEqual({ title: "Destination is read-only.", details });
    expect(reason("not-permitted")).toEqual({ title: "Permission denied.", details });
    expect(notMoved({ status: "read-only", page: "source" }, "Plan", tasks)).toEqual({
      title: "Page is read-only.",
      details: ["Page: “Plan”"],
    });
  });

  it("returns null when the block is in both places", () => {
    const answer: MoveBlocksAnswer = { status: "in-both", reason: "changed", targets: [] };
    expect(notMoved(answer, "Plan", { name: "Lisbon", asNewPage: false })).toBeNull();
  });
});
