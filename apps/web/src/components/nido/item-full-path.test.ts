import { describe, expect, it } from "vitest";
import { itemFullPath } from "./item-full-path";

describe("itemFullPath", () => {
  it("puts the path inside the Nest after the Nest's folder", () => {
    expect(itemFullPath("/home/sam/nido/nests/personal", "inbox/notes.md")).toBe(
      "/home/sam/nido/nests/personal/inbox/notes.md",
    );
  });

  it("uses the server's separator for a Windows folder", () => {
    expect(itemFullPath("C:\\Users\\sam\\nido\\nests\\personal", "inbox/notes.md")).toBe(
      "C:\\Users\\sam\\nido\\nests\\personal\\inbox\\notes.md",
    );
  });

  it("gives the Nest's folder itself for its top", () => {
    expect(itemFullPath("/home/sam/nido/nests/personal", ".")).toBe(
      "/home/sam/nido/nests/personal",
    );
  });

  it("doesn't double the separator after a folder at the top of a drive", () => {
    expect(itemFullPath("/", "inbox")).toBe("/inbox");
    expect(itemFullPath("D:\\", "inbox")).toBe("D:\\inbox");
  });
});
