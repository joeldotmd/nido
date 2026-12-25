import { describe, expect, it } from "vitest";
import { withSortOrderField } from "./sort-order-edit";

const order = { by: "name", direction: "ascending", folders: "first" } as const;

describe("withSortOrderField", () => {
  it("changes one field and keeps the others", () => {
    expect(withSortOrderField(order, "by", "size")).toEqual({ ...order, by: "size" });
    expect(withSortOrderField(order, "direction", "descending")).toEqual({
      ...order,
      direction: "descending",
    });
    expect(withSortOrderField(order, "folders", "mixed")).toEqual({ ...order, folders: "mixed" });
  });

  it("refuses a value that isn't one of the field's choices", () => {
    expect(withSortOrderField(order, "by", "mixed")).toBeNull();
    expect(withSortOrderField(order, "folders", "size")).toBeNull();
  });
});
