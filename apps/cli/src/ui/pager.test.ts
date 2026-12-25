import { describe, expect, test } from "bun:test";
import { shouldPageOutput, wrapPagerLines } from "./pager.js";

describe("CLI pager", () => {
  test("uses rendered terminal height rather than a fixed event count", () => {
    expect(
      shouldPageOutput(["one", "two", "three"], {
        headerLines: ["History", "3 events", ""],
        rows: 10,
        columns: 80,
      }),
    ).toBe(false);

    expect(
      shouldPageOutput(
        Array.from({ length: 10 }, (_, index) => `row ${index}`),
        {
          headerLines: ["History", "10 events", ""],
          rows: 10,
          columns: 80,
        },
      ),
    ).toBe(true);
  });

  test("accounts for wrapped long paths", () => {
    expect(
      shouldPageOutput(["demo-project/really-long-folder-name/another-folder/file.md"], {
        headerLines: ["History", "1 event", ""],
        rows: 5,
        columns: 20,
      }),
    ).toBe(true);
  });

  test("preserves ANSI styling and ASCII fallback content while wrapping", () => {
    const styled = `\u001b[1mMoved\u001b[22m [F] kanban.md`;
    const lines = wrapPagerLines([styled], 20);

    expect(lines.join("\n")).toContain("\u001b[1mMoved\u001b[22m");
    expect(Bun.stripANSI(lines.join(""))).toBe("Moved [F] kanban.md");
    expect(lines.every((line) => Bun.stringWidth(line) <= 20)).toBe(true);
  });

  test("measures emoji, CJK, combining Unicode, and ZWJ emoji by terminal width", () => {
    const samples = [
      "Moved 📄kanban.md → planning/kanban.md",
      "更新 📎資料.md → 計画/資料.md",
      "Moved cafe\u0301.md → archive/cafe\u0301.md",
      "Moved 👨‍👩‍👧‍👦-notes.md → family/👨‍👩‍👧‍👦-notes.md",
    ];

    for (const sample of samples) {
      const lines = wrapPagerLines([sample], 20);
      expect(lines.join("").replaceAll("\n", "")).toBe(sample);
      expect(lines.every((line) => Bun.stringWidth(line) <= 20)).toBe(true);
    }
  });
});
