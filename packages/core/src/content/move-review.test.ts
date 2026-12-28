import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { ContentTransferPlan, TransferLinkResult } from "./transfer-types.js";
import { moveLinkResultReview, moveReview } from "./move-review.js";

const edit = (line: number, note: "made-full-path" | "still-broken" | null = null) => ({
  start: 10,
  end: 20,
  line,
  before: `[[old-${line}]]`,
  after: `[[new-${line}]]`,
  replacement: `new-${line}`,
  note,
});

function plan(
  kind: "file" | "directory",
  links: ContentTransferPlan["links"],
): Pick<ContentTransferPlan, "snapshot" | "links"> {
  return {
    snapshot: { kind, entries: [], digest: "digest", totalBytes: 0 },
    links,
  };
}

const file = (path: string, movesWithSource: boolean, edits: ReturnType<typeof edit>[]) => ({
  nestRootPath: "/home/owner/nest",
  path,
  editNestRootPath: "/home/owner/nest",
  editPath: `moved/${path}`,
  movesWithSource,
  sha256: "a".repeat(64),
  edits,
});

describe("moveReview", () => {
  test("a folder move: the Links line, each file with its edits, and what won't be fixed", () => {
    const review = moveReview(
      plan("directory", {
        files: [
          file("index.md", false, [edit(3), edit(12, "made-full-path")]),
          file("a/b.md", true, [edit(1)]),
        ],
        breaking: [
          {
            nestRootPath: "/home/owner/nest",
            path: "x.md",
            line: 4,
            link: "[[x]]",
            reason: "no-path",
          },
        ],
        skipped: [
          {
            nestRootPath: "/home/owner/nest",
            path: "repo/c.md",
            reason: "git-repository",
            links: 2,
          },
        ],
      }),
    );
    expect(review).toEqual({
      links: "3 to update in 2 files: 1 moving, 1 staying",
      files: [
        {
          path: "index.md",
          moves: null,
          links: "2 links",
          edits: [
            { line: 3, before: "[[old-3]]", after: "[[new-3]]" },
            { line: 12, before: "[[old-12]]", after: "[[new-12]]" },
          ],
        },
        {
          path: "a/b.md",
          moves: "moves with the folder",
          links: "1 link",
          edits: [{ line: 1, before: "[[old-1]]", after: "[[new-1]]" }],
        },
      ],
      unfixed: [
        {
          path: "x.md",
          line: 4,
          link: "[[x]]",
          reason: "No path to the item",
        },
        {
          path: "repo/c.md",
          line: null,
          link: null,
          reason: "In a Git repository (2 links)",
        },
      ],
    });
  });

  test("names no Home, no Nest folder and no hash", () => {
    const review = JSON.stringify(
      moveReview(
        plan("file", { files: [file("a.md", true, [edit(1)])], breaking: [], skipped: [] }),
      ),
    );
    expect(review).not.toContain("/home/owner");
    expect(review).not.toContain("aaaa");
    expect(review).not.toContain("moved/");
  });

  test("a file move names the file that moves", () => {
    const review = moveReview(
      plan("file", { files: [file("a.md", true, [edit(1)])], breaking: [], skipped: [] }),
    );
    expect(review.files[0]?.moves).toBe("the file that moves");
    expect(review.links).toBe("1 to update in 1 file: 1 moving");
  });

  test("leaves out a part of the Links line that's zero, and counts in thousands", () => {
    const edits = Array.from({ length: 1200 }, (_, index) => edit(index + 1));
    const review = moveReview(
      plan("directory", { files: [file("a.md", false, edits)], breaking: [], skipped: [] }),
    );
    expect(review.links).toBe("1,200 to update in 1 file: 1 staying");
    expect(review.files[0]?.links).toBe("1,200 links");
  });

  test("says when there's nothing to update, with or without a link plan", () => {
    const empty = { links: "None to update", files: [], unfixed: [] };
    expect(moveReview(plan("file", { files: [], breaking: [], skipped: [] }))).toEqual(empty);
    expect(moveReview(plan("file", null))).toEqual(empty);
    expect(moveReview({ snapshot: null })).toEqual(empty);
  });

  test("a file it couldn't read for links gives the reason alone", () => {
    const review = moveReview(
      plan("file", {
        files: [],
        breaking: [],
        skipped: [{ nestRootPath: "/n", path: "latin.md", reason: "not-utf8", links: null }],
      }),
    );
    expect(review.unfixed).toEqual([
      { path: "latin.md", line: null, link: null, reason: "Unsupported text encoding" },
    ]);
  });
});

describe("moveLinkResultReview", () => {
  const outcome = { nestRootPath: "/n", path: "a.md", editNestRootPath: "/n", editPath: "b/a.md" };

  test("counts the links updated, and lists the files left by their place after the move", () => {
    const result: TransferLinkResult = {
      edited: [
        { ...outcome, outcome: "edited", links: 1000 },
        { ...outcome, outcome: "edited", links: 234 },
      ],
      skipped: [{ ...outcome, outcome: "skipped", reason: "changed", links: 1 }],
    };
    expect(moveLinkResultReview(result, "move")).toEqual({
      links: "1,234 updated in 2 files",
      unfixed: [
        {
          path: "b/a.md",
          line: null,
          link: null,
          reason: "Changed during the move (1 link)",
        },
      ],
    });
  });

  test("says whether the file changed during the move or the copy", () => {
    const result: TransferLinkResult = {
      edited: [],
      skipped: [{ ...outcome, outcome: "skipped", reason: "changed", links: 1 }],
    };
    const reasons = (operation: "move" | "copy") =>
      moveLinkResultReview(result, operation)?.unfixed.map((entry) => entry.reason);
    expect(reasons("move")).toEqual(["Changed during the move (1 link)"]);
    expect(reasons("copy")).toEqual(["Changed during the copy (1 link)"]);
  });

  test("says none were updated when every file was left, and is null when none was touched", () => {
    const skipped: TransferLinkResult["skipped"] = [
      { ...outcome, outcome: "skipped", reason: "unreadable", links: null },
    ];
    expect(moveLinkResultReview({ edited: [], skipped }, "move")?.links).toBe("None updated");
    expect(moveLinkResultReview({ edited: [], skipped: [] }, "move")).toBeNull();
  });
});

// The Web bundles this module, so it may import nothing but erased types from the content contract.
test("imports only erased types from the content contract", () => {
  const source = readFileSync(new URL("./move-review.ts", import.meta.url), "utf8").replace(
    /^import type \{[^}]*\} from "\.\/content-contract\.js";$/gm,
    "",
  );
  expect(source).not.toMatch(
    /^\s*import\b|^\s*export\s*(?:type\s*)?(?:\*|\{[^}]*\})\s*from\b|\bimport\s*\(|\brequire\s*\(/m,
  );
});
