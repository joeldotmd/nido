import { describe, expect, it } from "vitest";
import { canDropAllInto, canDropInto, isAtOrInside } from "./nest-path";

describe("canDropInto", () => {
  it("rejects the item itself, its parent, and its descendants", () => {
    expect(canDropInto("inbox", "inbox")).toBe(false);
    expect(canDropInto("inbox/note.md", "inbox")).toBe(false);
    expect(canDropInto("inbox", ".")).toBe(false);
    expect(canDropInto("inbox", "inbox/receipts")).toBe(false);
    expect(canDropInto("inbox", "inbox/receipts/2026")).toBe(false);
  });

  it("accepts higher ancestors and unrelated folders", () => {
    expect(canDropInto("inbox/receipts/may.pdf", "inbox")).toBe(true);
    expect(canDropInto("inbox/note.md", ".")).toBe(true);
    expect(canDropInto("inbox/note.md", "archive/2025")).toBe(true);
  });

  it("accepts the item’s own folder for a copy but not the item or its descendants", () => {
    expect(canDropInto("inbox/note.md", "inbox", true)).toBe(true);
    expect(canDropInto("inbox", ".", true)).toBe(true);
    expect(canDropInto("inbox", "inbox", true)).toBe(false);
    expect(canDropInto("inbox", "inbox/receipts", true)).toBe(false);
  });

  it("allows drops from notes into notes-old because the names differ", () => {
    expect(canDropInto("notes", "notes-old")).toBe(true);
    expect(isAtOrInside("notes-old/a.md", "notes")).toBe(false);
    expect(isAtOrInside("notes/a.md", "notes")).toBe(true);
  });
});

describe("canDropAllInto", () => {
  it("allows a move if at least one item comes from another folder and a copy even if all items are already there", () => {
    expect(canDropAllInto(["inbox/a.md", "archive/b.md"], "inbox")).toBe(true);
    expect(canDropAllInto(["inbox/a.md", "inbox/b.md"], "inbox")).toBe(false);
    expect(canDropAllInto(["inbox/a.md", "inbox/b.md"], "inbox", true)).toBe(true);
  });

  it("rejects a selected folder and its subfolders as drop targets", () => {
    expect(canDropAllInto(["inbox/a.md", "archive"], "archive")).toBe(false);
    expect(canDropAllInto(["inbox/a.md", "archive"], "archive/2025", true)).toBe(false);
  });
});
