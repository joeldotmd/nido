import { describe, expect, test } from "vitest";
import { deletedText, deleteQuestion, emptiedText, emptyTrashQuestion } from "./delete-text";

const file = {
  name: "boarding-pass.pdf",
  kind: "file",
  items: null,
  versionHistory: null,
} as const;
const folder = (items: number) =>
  ({ name: "receipts", kind: "container", items, versionHistory: null }) as const;

describe("deleteQuestion", () => {
  test("quotes the item name and includes the count for nonempty folders", () => {
    expect(deleteQuestion(file)).toBe("This will permanently delete “boarding-pass.pdf”.");
    expect(deleteQuestion(folder(14))).toBe(
      "This will permanently delete the “receipts” folder and all 14 items inside it.",
    );
    expect(deleteQuestion(folder(1))).toBe(
      "This will permanently delete the “receipts” folder and the item inside it.",
    );
    expect(deleteQuestion({ ...folder(0), versionHistory: "deleted-too" })).toBe(
      "This will permanently delete the “receipts” folder. The version history for this folder will be deleted too.",
    );
  });
});

describe("the other texts", () => {
  test("shows the item count and names the selected Pages or Projects tab", () => {
    expect(emptyTrashQuestion(1, "all")).toBe(
      "This will permanently delete the only item in the trash.",
    );
    expect(emptyTrashQuestion(6, "all")).toBe(
      "This will permanently delete all 6 items in the trash.",
    );
    expect(emptyTrashQuestion(1, "projects")).toBe(
      "This will permanently delete the item shown under “Projects” in the trash. This includes everything inside any listed folder.",
    );
    expect(emptyTrashQuestion(6, "pages")).toBe(
      "This will permanently delete all 6 items shown under “Pages” in the trash. This includes everything inside any listed folder.",
    );
  });

  test("count what went, with the words for one item", () => {
    expect(emptiedText(6)).toBe("Deleted 6 items from the trash");
    expect(emptiedText(0)).toBe("No items were deleted.");
    expect(emptiedText(1)).toBe("Deleted 1 item from the trash");
    expect(deletedText("inbox/boarding-pass.pdf")).toBe("Deleted `inbox/boarding-pass.pdf`");
  });
});
