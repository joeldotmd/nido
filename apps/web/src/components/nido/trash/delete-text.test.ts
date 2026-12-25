import { describe, expect, test } from "vitest";
import { deletedText, deleteQuestion, emptiedText } from "./delete-text";

const file = {
  name: "boarding-pass.pdf",
  kind: "file",
  items: null,
  versionHistory: null,
} as const;
const folder = (items: number) =>
  ({ name: "receipts", kind: "container", items, versionHistory: null }) as const;

describe("deleteQuestion", () => {
  test("writes the item's name in quotes", () => {
    expect(deleteQuestion(file)).toBe("This will permanently delete “boarding-pass.pdf”.");
    expect(deleteQuestion(folder(14))).toBe(
      "This will permanently delete the “receipts” folder and all of its (14) items.",
    );
  });
});

describe("the other texts", () => {
  test("count what went, with the words for one item", () => {
    expect(emptiedText(6)).toBe("Deleted 6 items from the trash");
    expect(emptiedText(1)).toBe("Deleted 1 item from the trash");
    expect(deletedText("inbox/boarding-pass.pdf")).toBe("Deleted `inbox/boarding-pass.pdf`");
  });
});
