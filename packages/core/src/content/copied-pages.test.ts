import { describe, expect, test } from "bun:test";
import { copiedPageText, numberedTitle } from "./copied-pages.js";

const OLD = "0190f0a0-0000-7000-8000-000000000001";
const NEW = "0190f0a0-0000-7000-8000-000000000002";

describe("numberedTitle", () => {
  test("adds the number, or puts it in place of the one there", () => {
    expect(numberedTitle("Meeting notes", 2)).toBe("Meeting notes (2)");
    expect(numberedTitle("Meeting notes (2)", 3, 2)).toBe("Meeting notes (3)");
  });

  test("keeps a number the name didn't have", () => {
    expect(numberedTitle("Budget (2026)", 2)).toBe("Budget (2026) (2)");
    expect(numberedTitle("Budget (2026)", 3, 2)).toBe("Budget (2026) (3)");
  });
});

describe("copiedPageText", () => {
  test("swaps the ID and numbers the title, changing nothing else", () => {
    const text = [
      "---",
      "title: Meeting notes # shown in the lists",
      "nido:",
      "  schema: nido.page.v1",
      `  id: ${OLD}`,
      "---",
      "# Body",
      "",
    ].join("\r\n");
    const page = {
      path: "page.md",
      id: { from: OLD, to: NEW },
      title: { from: "Meeting notes", to: "Meeting notes (2)" },
    };
    expect(copiedPageText(text, page)).toBe(
      text.replace(OLD, NEW).replace("Meeting notes #", "Meeting notes (2) #"),
    );
  });

  test("keeps a quoted title's quotes", () => {
    const text = `---\ntitle: 'Notes (2)'\n---\nBody\n`;
    const page = { path: "page.md", id: null, title: { from: "Notes (2)", to: "Notes (3)" } };
    expect(copiedPageText(text, page)).toBe(`---\ntitle: 'Notes (3)'\n---\nBody\n`);
  });

  test("numbers a one-letter title", () => {
    const text = `---\ntitle: t\n---\n`;
    const page = { path: "page.md", id: null, title: { from: "t", to: "t (2)" } };
    expect(copiedPageText(text, page)).toBe(`---\ntitle: t (2)\n---\n`);
  });

  test("gives null for a title written over several lines", () => {
    const text = `---\ntitle: >\n  Meeting\n  notes\n---\nBody\n`;
    const page = {
      path: "page.md",
      id: null,
      title: { from: "Meeting notes", to: "Meeting notes (2)" },
    };
    expect(copiedPageText(text, page)).toBeNull();
  });
});
