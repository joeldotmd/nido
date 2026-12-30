import { describe, expect, test } from "bun:test";
import type {
  ContentTransferExecutionResult,
  ContentTransferPlan,
  MoveLinkPlan,
  SkippedLinkFileReason,
  TrashEntry,
  TransferLinkResult,
  UnfinishedTransfer,
} from "@nido/core";
import { TrashError, UndoError } from "@nido/core";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse, resolve } from "node:path";
import { printExecutionResult, runContentTransferCommand } from "./content-transfer.js";
import { runRecoverCommand } from "./transfer-recover.js";

function readyPlan(operation: "copy" | "move" = "copy"): ContentTransferPlan {
  return {
    schema: "nido.transfer-plan.v1",
    id: "plan-1",
    operation,
    status: "ready",
    source: {
      kind: "file",
      path: "notes.txt",
      name: "notes.txt",
      parentPath: ".",
      system: false,
    },
    sourceRootPath: "/source",
    sourcePath: "notes.txt",
    targetRootPath: "/target",
    targetPath: "inbox/notes.txt",
    nestRootPath: "/target",
    snapshot: {
      kind: "file",
      entries: [{ path: ".", kind: "file", sha256: "abc", bytes: 5 }],
      digest: "digest",
      totalBytes: 5,
    },
    conflicts: [],
    requiresConfirmation: true,
  };
}

/** A folder move whose links need edits in two files, with one of each thing it can't fix. */
function movePlanWithLinks(): ContentTransferPlan {
  const edit = (
    line: number,
    before: string,
    after: string,
    note: "made-full-path" | null = null,
  ) => ({
    start: 0,
    end: 0,
    line,
    before,
    after,
    replacement: "",
    note,
  });
  const links: MoveLinkPlan = {
    files: [
      {
        nestRootPath: "/nest",
        path: "index.md",
        editNestRootPath: "/nest",
        editPath: "index.md",
        movesWithSource: false,
        sha256: "abc",
        edits: [
          edit(3, "[[projects/nido/plan|Plan]]", "[[personal/nido/plan|Plan]]"),
          edit(12, "[[plan]]", "[[personal/nido/plan]]", "made-full-path"),
        ],
      },
      {
        nestRootPath: "/nest",
        path: "projects/nido/notes.md",
        editNestRootPath: "/nest",
        editPath: "personal/nido/notes.md",
        movesWithSource: true,
        sha256: "def",
        edits: [edit(1, "[a](../../concepts/a.md)", "[a](../../concepts/a.md)")],
      },
    ],
    breaking: [
      { nestRootPath: "/nest", path: "other.md", line: 4, link: "[[x]]", reason: "no-path" },
    ],
    skipped: [{ nestRootPath: "/nest", path: "repo/notes.md", reason: "git-repository", links: 2 }],
  };
  const plan = readyPlan("move");
  return {
    ...plan,
    sourcePath: "projects/nido",
    targetPath: "personal/nido",
    snapshot: { ...plan.snapshot!, kind: "directory" },
    links,
  };
}

const LINK_FIELDS = ["Links:        3 to update in 2 files: 1 moving, 1 staying"];

const UNFIXED = [
  "Links that will break: 1",
  "  other.md:4  [[x]]  No path to the item",
  "",
  "Files not updated: 1",
  "  repo/notes.md  In a Git repository (2 links)",
];

function complete(
  operation: "copy" | "move",
  links: TransferLinkResult | null = null,
): Extract<ContentTransferExecutionResult, { status: "complete" }> {
  return {
    status: "complete",
    id: "transfer-1",
    operation,
    sourcePath: operation === "move" ? "projects/nido" : "notes.txt",
    targetPath: operation === "move" ? "personal/nido" : "inbox/notes.txt",
    auditPath: "/nest/.nido/audit/transfers/transfer-1.json",
    recovered: false,
    undo: { nestRootPath: "/nest", fromOtherNest: false },
    links,
  };
}

async function runMove(plan: ContentTransferPlan, options: { dryRun?: boolean }) {
  const output: string[] = [];
  await runContentTransferCommand(
    "move",
    "projects/nido",
    "personal/nido",
    {
      rootPath: "/nest",
      sourceCwd: "/nest",
      print: (line) => output.push(line),
      printError: (line) => output.push(line),
      iconMode: "none",
      plan: async () => plan,
      confirm: async () => false,
    },
    options,
  );
  // From the Links field on; the fields before it are the transfer's own.
  return output.slice(output.findIndex((line) => line.startsWith("Links:")));
}

describe("a move's link preview", () => {
  test("--dry-run lists every edit by file, then the links that will break and the files not updated", async () => {
    expect(await runMove(movePlanWithLinks(), { dryRun: true })).toEqual([
      ...LINK_FIELDS,
      "",
      "index.md",
      "   3  [[projects/nido/plan|Plan]]",
      "  ->  [[personal/nido/plan|Plan]]",
      "  12  [[plan]]",
      "  ->  [[personal/nido/plan]]",
      "",
      "projects/nido/notes.md  (moves with the folder)",
      "   1  [a](../../concepts/a.md)",
      "  ->  [a](../../concepts/a.md)",
      "",
      ...UNFIXED,
      "",
      "Dry run: no filesystem changes were made.",
    ]);
  });

  test("--dry-run prints the whole preview, word for word", async () => {
    const output: string[] = [];
    let executed = false;
    const success = await runContentTransferCommand(
      "move",
      "projects/nido",
      "personal/nido",
      {
        rootPath: "/nest",
        sourceCwd: "/nest",
        print: (line) => output.push(line),
        printError: (line) => output.push(line),
        iconMode: "none",
        plan: async () => movePlanWithLinks(),
        execute: async () => {
          executed = true;
          return complete("move");
        },
      },
      { dryRun: true },
    );
    expect(success).toBe(true);
    expect(executed).toBe(false);
    expect(output).toEqual([
      "Operation:    Move",
      "Source:       notes.txt (File)",
      "Target:       personal/nido",
      "Entries:      1",
      "Bytes:        5",
      "Status:       Ready",
      "Collision:    Destination must not already exist",
      ...LINK_FIELDS,
      "",
      "index.md",
      "   3  [[projects/nido/plan|Plan]]",
      "  ->  [[personal/nido/plan|Plan]]",
      "  12  [[plan]]",
      "  ->  [[personal/nido/plan]]",
      "",
      "projects/nido/notes.md  (moves with the folder)",
      "   1  [a](../../concepts/a.md)",
      "  ->  [a](../../concepts/a.md)",
      "",
      ...UNFIXED,
      "",
      "Dry run: no filesystem changes were made.",
    ]);
  });

  test("the Links field leaves out a part that's zero", async () => {
    const plan = movePlanWithLinks();
    const links = plan.links!;
    const moving = { ...plan, links: { ...links, files: [links.files[1]!] } };
    expect((await runMove(moving, { dryRun: true }))[0]).toBe(
      "Links:        1 to update in 1 file: 1 moving",
    );
    const staying = { ...plan, links: { ...links, files: [links.files[0]!] } };
    expect((await runMove(staying, { dryRun: true }))[0]).toBe(
      "Links:        2 to update in 1 file: 1 staying",
    );
  });

  test("prints every reason it can give, word for word", async () => {
    const plan = readyPlan("move");
    const edit = (line: number, note: "made-full-path" | "still-broken" | null) => ({
      start: 0,
      end: 0,
      line,
      before: `[[old-${line}]]`,
      after: `[[new-${line}]]`,
      replacement: "",
      note,
    });
    const skipped = (path: string, reason: SkippedLinkFileReason, links: number | null) => ({
      nestRootPath: "/nest",
      path,
      reason,
      links,
    });
    plan.links = {
      files: [
        {
          nestRootPath: "/nest",
          path: "notes.txt",
          editNestRootPath: "/nest",
          editPath: "inbox/notes.txt",
          movesWithSource: true,
          sha256: "abc",
          edits: Array.from({ length: 1200 }, (_, index) =>
            edit(index + 1, index === 0 ? "made-full-path" : index === 1 ? "still-broken" : null),
          ),
        },
      ],
      breaking: [
        { nestRootPath: "/nest", path: "a.md", line: 1, link: "[[x]]", reason: "another-nest" },
        { nestRootPath: "/nest", path: "notes/b.md", line: 12, link: "[[y]]", reason: "no-path" },
        { nestRootPath: "/nest", path: "c.md", line: 3, link: "[[long z]]", reason: "left" },
        {
          nestRootPath: "/nest",
          path: "日本.md",
          line: 4,
          link: "[[日本]]",
          reason: "matches-copy",
        },
      ],
      skipped: [
        skipped("repo/a.md", "git-repository", 1),
        skipped(".stversions/a.md", "syncthing", 3),
        skipped("locked.md", "unwritable", 2),
        skipped("latin.md", "not-utf8", null),
        skipped("gone.md", "unreadable", null),
        { ...skipped("sealed", "unreadable", null), folder: true },
        skipped("odd.md", "check-failed", 1),
        skipped("busy.md", "changed", 1200),
      ],
    };
    const output = await runMove(plan, { dryRun: true });
    expect(output[0]).toBe("Links:        1,200 to update in 1 file: 1 moving");
    expect(output[2]).toBe("notes.txt  (the file that moves)");
    // An edit with a note is only listed above, with the other edits.
    expect(output.slice(output.indexOf("Links that will break: 4"))).toEqual([
      "Links that will break: 4",
      "  a.md:1         [[x]]       Links can't cross Nests",
      "  notes/b.md:12  [[y]]       No path to the item",
      "  c.md:3         [[long z]]  You chose not to update links",
      "  日本.md:4      [[日本]]    Also matches the copy",
      "",
      "Files not updated: 8",
      "  repo/a.md         In a Git repository (1 link)",
      "  .stversions/a.md  Used by Syncthing (3 links)",
      "  locked.md         Unable to save changes (2 links)",
      "  latin.md          Unsupported text encoding",
      "  gone.md           Unable to read file",
      "  sealed            Unable to read folder",
      "  odd.md            Unable to update links safely (1 link)",
      "  busy.md           Changed during the move (1,200 links)",
      "",
      "Dry run: no filesystem changes were made.",
    ]);
  });

  test("a move that needs no link edits says so", async () => {
    const plan = { ...readyPlan("move"), links: { files: [], breaking: [], skipped: [] } };
    expect(await runMove(plan, { dryRun: true })).toEqual([
      "Links:        None to update",
      "",
      "Dry run: no filesystem changes were made.",
    ]);
  });
});

describe("a move's link updates", () => {
  test("--leave-links and --leave-links-in reach the plan, each path read like the source", async () => {
    const calls: unknown[] = [];
    await runContentTransferCommand(
      "move",
      "projects/nido",
      "personal/nido",
      {
        rootPath: "/nest",
        sourceCwd: "/nest/projects",
        print: () => undefined,
        printError: () => undefined,
        iconMode: "none",
        plan: async (...args) => {
          calls.push(args[5]);
          return movePlanWithLinks();
        },
      },
      { dryRun: true, leaveLinks: true, leaveLinksIn: ["sealed.md", "../archive"] },
    );
    expect(calls).toEqual([
      {
        leaveLinks: true,
        leaveLinksIn: [resolve("/nest/projects/sealed.md"), resolve("/nest/archive")],
      },
    ]);
  });

  test("a link in a file left as written is listed as breaking", async () => {
    const plan = movePlanWithLinks();
    plan.links = {
      files: [],
      breaking: [
        {
          nestRootPath: "/nest",
          path: "sealed.md",
          line: 2,
          link: "[[projects/nido/plan]]",
          reason: "left",
        },
      ],
      skipped: [],
    };
    expect(await runMove(plan, { dryRun: true })).toEqual([
      "Links:        None to update",
      "",
      "Links that will break: 1",
      "  sealed.md:2  [[projects/nido/plan]]  You chose not to update links",
      "",
      "Dry run: no filesystem changes were made.",
    ]);
  });

  test("a move from another Nest names the Nest it went into, when the Home lists both", async () => {
    const run = async (listed: string[]) => {
      const output: string[] = [];
      await runContentTransferCommand("move", "projects/nido", "personal/nido", {
        rootPath: "/work",
        sourceCwd: "/personal",
        print: (line) => output.push(line),
        printError: (line) => output.push(line),
        iconMode: "none",
        nestName: async (rootPath) => (listed.includes(rootPath) ? rootPath.slice(1) : null),
        plan: async () => movePlanWithLinks(),
        execute: async () => ({
          ...complete("move"),
          undo: { nestRootPath: "/work", fromOtherNest: true, movedFromNest: "/personal" },
        }),
      });
      return output;
    };
    const moved = "Moved `projects/nido` to `personal/nido`";
    expect(await run(["/work", "/personal"])).toEqual([
      moved,
      "Run `nido undo transfer-1 --nest work` to undo it.",
    ]);
    expect(await run(["/work"])).toEqual([moved]);
  });

  test("a move that can't be undone prints no undo line", async () => {
    const output: string[] = [];
    const success = await runContentTransferCommand("move", "projects/nido", "personal/nido", {
      rootPath: "/nest",
      sourceCwd: "/other",
      print: (line) => output.push(line),
      printError: (line) => output.push(line),
      iconMode: "none",
      plan: async () => movePlanWithLinks(),
      execute: async () => ({ ...complete("move"), undo: null }),
    });
    expect(success).toBe(true);
    expect(output).toEqual(["Moved `projects/nido` to `personal/nido`"]);
  });

  test("a copy from another Nest says to undo it with `--nest` and the Nest it went into", async () => {
    const output: string[] = [];
    const roots: string[] = [];
    await printExecutionResult(
      { ...complete("copy"), undo: { nestRootPath: "/work", fromOtherNest: true } },
      {
        print: (line) => output.push(line),
        printError: (line) => output.push(line),
        iconMode: "none",
        nestName: async (rootPath) => {
          roots.push(rootPath);
          return "work";
        },
      },
    );
    expect(roots).toEqual(["/work"]);
    expect(output.at(-1)).toBe("Run `nido undo transfer-1 --nest work` to undo it.");
  });

  test("a move prints one line and how to undo it when it's done, even when links were left", async () => {
    const output: string[] = [];
    const success = await runContentTransferCommand("move", "projects/nido", "personal/nido", {
      rootPath: "/nest",
      sourceCwd: "/nest",
      print: (line) => output.push(line),
      printError: (line) => output.push(line),
      iconMode: "none",
      plan: async () => movePlanWithLinks(),
      execute: async () =>
        complete("move", {
          edited: [
            {
              nestRootPath: "/nest",
              path: "index.md",
              editNestRootPath: "/nest",
              editPath: "index.md",
              outcome: "edited",
              links: 2,
            },
          ],
          skipped: [
            {
              nestRootPath: "/nest",
              path: "projects/nido/notes.md",
              editNestRootPath: "/nest",
              editPath: "personal/nido/notes.md",
              outcome: "skipped",
              reason: "changed",
              links: 1,
            },
          ],
        }),
    });
    expect(success).toBe(true);
    expect(output).toEqual([
      "Moved `projects/nido` to `personal/nido`",
      "Run `nido undo transfer-1` to undo it.",
    ]);
  });

  test("the result counts in thousands, says when none were updated, and is quiet when nothing was touched", async () => {
    const edited = (path: string, links: number) => ({
      nestRootPath: "/nest",
      path,
      editNestRootPath: "/nest",
      editPath: path,
      outcome: "edited" as const,
      links,
    });
    const skipped = {
      ...edited("busy.md", 0),
      outcome: "skipped" as const,
      reason: "unreadable" as const,
      links: null,
    };
    const resultLines = async (links: TransferLinkResult, operation: "copy" | "move" = "move") => {
      const output: string[] = [];
      await printExecutionResult(
        {
          status: "complete",
          id: "transfer-1",
          operation,
          sourcePath: "a",
          targetPath: "b",
          auditPath: "/nest/.nido/audit/transfers/transfer-1.json",
          recovered: false,
          links,
          undo: { nestRootPath: "/nest", fromOtherNest: false },
        },
        {
          print: (line) => output.push(line),
          printError: (line) => output.push(line),
          iconMode: "none",
        },
      );
      // After the result and its Transfer ID, before the line saying how to undo it.
      expect(output.at(-1)).toBe("Run `nido undo transfer-1` to undo it.");
      return output.slice(2, -1);
    };
    expect(
      await resultLines({ edited: [edited("a.md", 1000), edited("b.md", 234)], skipped: [] }),
    ).toEqual(["Links:        1,234 updated in 2 files"]);
    expect(await resultLines({ edited: [], skipped: [skipped] })).toEqual([
      "Links:        None updated",
      "",
      "Files not updated: 1",
      "  busy.md  Unable to read file",
    ]);
    const changed = { ...skipped, reason: "changed" as const, links: 1 };
    expect((await resultLines({ edited: [], skipped: [changed] }, "copy")).at(-1)).toBe(
      "  busy.md  Changed during the copy (1 link)",
    );
    expect((await resultLines({ edited: [], skipped: [changed] }, "move")).at(-1)).toBe(
      "  busy.md  Changed during the move (1 link)",
    );
    expect(await resultLines({ edited: [], skipped: [] })).toEqual([]);
  });
});

describe("content transfer CLI", () => {
  test("dry-run prints a ready plan and never executes", async () => {
    const output: string[] = [];
    let executed = false;
    const success = await runContentTransferCommand(
      "copy",
      "notes.txt",
      "inbox/notes.txt",
      {
        rootPath: "/target",
        sourceCwd: "/source",
        print: (line) => output.push(line),
        printError: (line) => output.push(line),
        iconMode: "none",
        plan: async () => readyPlan(),
        execute: async () => {
          executed = true;
          throw new Error("should not execute");
        },
      },
      { dryRun: true },
    );

    expect(success).toBe(true);
    expect(executed).toBe(false);
    expect(output.some((line) => line.includes("Dry run"))).toBe(true);
  });

  test("a move runs right away, without asking, and is recorded as a CLI move", async () => {
    const approvals: unknown[] = [];
    const asked: string[] = [];
    const output: string[] = [];
    const success = await runContentTransferCommand("move", "projects/nido", "personal/nido", {
      rootPath: "/nest",
      sourceCwd: "/nest",
      print: (line) => output.push(line),
      printError: (line) => output.push(line),
      iconMode: "none",
      confirm: async (message) => {
        asked.push(message);
        return false;
      },
      plan: async () => movePlanWithLinks(),
      execute: async (_plan, approval) => {
        approvals.push(approval);
        return complete("move");
      },
    });
    expect(success).toBe(true);
    expect(asked).toEqual([]);
    expect(approvals).toEqual([{ confirmed: true, planId: "plan-1", authority: "local-cli" }]);
    expect(output).toEqual([
      "Moved `projects/nido` to `personal/nido`",
      "Run `nido undo transfer-1` to undo it.",
    ]);
  });

  test("a move with a conflict is refused before anything moves", async () => {
    const output: string[] = [];
    let executed = false;
    const success = await runContentTransferCommand("move", "projects/nido", "personal/nido", {
      rootPath: "/nest",
      sourceCwd: "/nest",
      print: (line) => output.push(line),
      printError: (line) => output.push(line),
      iconMode: "none",
      plan: async () => ({
        ...movePlanWithLinks(),
        status: "conflict",
        conflicts: [
          {
            code: "target-parent-missing",
            message: "Import destination parent does not exist",
            path: "personal",
          },
        ],
      }),
      execute: async () => {
        executed = true;
        return complete("move");
      },
    });
    expect(success).toBe(false);
    expect(executed).toBe(false);
    expect(output).toEqual([
      "Conflict: target-parent-missing: Import destination parent does not exist [personal]",
    ]);
  });

  test("a move to a place under a file says why and changes nothing", async () => {
    const nest = await mkdtemp(join(tmpdir(), "nido-cli-move-under-file-"));
    try {
      await mkdir(join(nest, ".nido"));
      await writeFile(join(nest, "plan.md"), "# Plan\n");
      await writeFile(join(nest, "notes.md"), "# Notes\n");
      for (const target of ["notes.md/plan.md", "notes.md/a/b/plan.md"]) {
        const output: string[] = [];
        let executed = false;
        const success = await runContentTransferCommand("move", "plan.md", target, {
          rootPath: nest,
          sourceCwd: nest,
          print: (line) => output.push(line),
          printError: (line) => output.push(line),
          iconMode: "none",
          nestName: async () => null,
          execute: async () => {
            executed = true;
            return complete("move");
          },
        });
        expect(success).toBe(false);
        expect(executed).toBe(false);
        expect(output).toEqual([
          "Conflict: target-parent-not-directory: Import destination parent is not a directory [notes.md]",
        ]);
      }
      expect((await readdir(nest)).sort()).toEqual([".nido", "notes.md", "plan.md"]);
      expect(await readFile(join(nest, "notes.md"), "utf8")).toBe("# Notes\n");
    } finally {
      await rm(nest, { recursive: true, force: true });
    }
  });

  describe("when the target's name is taken", () => {
    const takenPlan = (): ContentTransferPlan => ({
      ...movePlanWithLinks(),
      status: "conflict",
      links: null,
      conflicts: [
        {
          code: "target-exists",
          message: "Import destination already exists; merge/overwrite policy is not implicit",
          path: "personal/nido",
        },
      ],
    });
    const replacedEntry: TrashEntry = {
      schema: "nido.trash-entry.v1",
      id: "entry-1",
      path: "personal/nido",
      name: "nido",
      kind: "container",
      role: null,
      chat: null,
      trashedAt: "2026-12-11T09:00:00.000Z",
      authority: "local-cli",
      ids: [],
      size: 10,
      items: 2,
      pages: 0,
      projects: 0,
    };

    /** A move whose plan is taken until it's given a choice, run with `deps`. */
    async function move(
      deps: {
        interactive?: boolean;
        answer?: "keep-both" | "replace" | null;
        duplicateNames?: "ask" | "keep-both" | "replace";
        target?: string;
      },
      ifTaken?: "keep-both" | "replace",
      operation: "move" | "copy" = "move",
      yes = true,
    ) {
      const output: string[] = [];
      const asked: string[] = [];
      const approvals: string[] = [];
      const choices: unknown[] = [];
      const success = await runContentTransferCommand(
        operation,
        "projects/nido",
        deps.target ?? "personal/nido",
        {
          rootPath: "/nest",
          sourceCwd: "/nest",
          print: (line) => output.push(line),
          printError: (line) => output.push(line),
          iconMode: "none",
          interactive: deps.interactive,
          duplicateNames: deps.duplicateNames,
          askIfTaken: async (line) => {
            asked.push(line);
            return deps.answer ?? null;
          },
          confirm: async (message) => {
            approvals.push(message);
            return true;
          },
          plan: async (_op, _sr, _sp, _tr, _tp, options) => {
            choices.push(options?.ifTaken);
            if (options?.ifTaken === "keep-both") {
              return {
                ...movePlanWithLinks(),
                operation,
                links: null,
                targetPath: "personal/nido (2)",
              };
            }
            if (options?.ifTaken === "replace") {
              return { ...movePlanWithLinks(), operation, links: null, replacesTarget: true };
            }
            return { ...takenPlan(), operation };
          },
          execute: async (planned) => {
            const done = complete(operation);
            if (done.status !== "complete") throw new Error(done.status);
            return {
              ...done,
              targetPath: planned.targetPath,
              ...(planned.replacesTarget && { replaced: replacedEntry }),
            };
          },
        },
        { ifTaken, yes },
      );
      return { success, output, asked, approvals, choices };
    }

    test("without a terminal, it says which flag to add and moves nothing", async () => {
      const { success, output, choices } = await move({ interactive: false });
      expect(success).toBe(false);
      expect(choices).toEqual([undefined]);
      expect(output).toEqual([
        "Unable to move `projects/nido`: “nido” already exists in `personal`.",
        "Add `--keep-both` or `--replace`.",
      ]);
    });

    test("under the Duplicate names setting's Keep both, keeps both without asking or a flag", async () => {
      for (const interactive of [false, true]) {
        const { success, output, asked, choices } = await move({
          interactive,
          duplicateNames: "keep-both",
        });
        expect(success).toBe(true);
        expect(asked).toEqual([]);
        expect(choices).toEqual(["keep-both"]);
        expect(output).toEqual([
          "Moved `projects/nido` to `personal/nido (2)`",
          "Run `nido undo transfer-1` to undo it.",
        ]);
      }
    });

    test("a copy follows Keep both too", async () => {
      const { success, approvals, choices } = await move(
        { duplicateNames: "keep-both" },
        undefined,
        "copy",
        false,
      );
      expect(success).toBe(true);
      expect(choices).toEqual(["keep-both"]);
      expect(approvals).toEqual(["Copy projects/nido to personal/nido (2)?"]);
    });

    test("under the Duplicate names setting's Replace, replaces without asking or a flag", async () => {
      for (const interactive of [false, true]) {
        const { success, output, asked, choices } = await move({
          interactive,
          duplicateNames: "replace",
        });
        expect(success).toBe(true);
        expect(asked).toEqual([]);
        expect(choices).toEqual(["replace"]);
        expect(output).toEqual([
          "Moved `personal/nido` to trash",
          "Moved `projects/nido` to `personal/nido`",
          "Run `nido undo transfer-1` to undo it.",
        ]);
      }
    });

    test("a copy follows Replace too", async () => {
      const { success, output, choices } = await move(
        { interactive: false, duplicateNames: "replace" },
        undefined,
        "copy",
      );
      expect(success).toBe(true);
      expect(choices).toEqual(["replace"]);
      expect(output).toContain("Moved `personal/nido` to trash");
    });

    test("a flag wins over the setting", async () => {
      const { choices } = await move({ duplicateNames: "keep-both" }, "replace");
      expect(choices).toEqual(["replace"]);
    });

    test("a move in its own folder is a rename: under Keep both or Replace it still says which flag to add", async () => {
      for (const duplicateNames of ["keep-both", "replace"] as const) {
        const { success, output, choices } = await move({
          interactive: false,
          duplicateNames,
          target: "projects/nido-app",
        });
        expect(success).toBe(false);
        expect(choices).toEqual([undefined]);
        expect(output.at(-1)).toBe("Add `--keep-both` or `--replace`.");
      }
    });

    test("in a terminal, it asks and keeps both under a new name", async () => {
      const { success, output, asked, choices } = await move({
        interactive: true,
        answer: "keep-both",
      });
      expect(success).toBe(true);
      expect(asked).toEqual(["“nido” already exists in `personal`."]);
      expect(choices).toEqual([undefined, "keep-both"]);
      expect(output).toEqual([
        "Moved `projects/nido` to `personal/nido (2)`",
        "Run `nido undo transfer-1` to undo it.",
      ]);
    });

    test("in a terminal, Cancel moves nothing", async () => {
      const { success, output, choices } = await move({ interactive: true, answer: null });
      expect(success).toBe(true);
      expect(choices).toEqual([undefined]);
      expect(output).toEqual([]);
    });

    test("--replace says what went to trash first", async () => {
      const { success, output, asked } = await move({ interactive: true }, "replace");
      expect(success).toBe(true);
      expect(asked).toEqual([]);
      expect(output).toEqual([
        "Moved `personal/nido` to trash",
        "Moved `projects/nido` to `personal/nido`",
        "Run `nido undo transfer-1` to undo it.",
      ]);
    });

    test("a copy with Keep both asks to copy to the new name", async () => {
      const { success, approvals } = await move({}, "keep-both", "copy", false);
      expect(success).toBe(true);
      expect(approvals).toEqual(["Copy projects/nido to personal/nido (2)?"]);
    });

    test("with --keep-both and no free name left, shows the conflict, not the flags", async () => {
      const output: string[] = [];
      const success = await runContentTransferCommand(
        "move",
        "projects/nido",
        "personal/nido",
        {
          rootPath: "/nest",
          sourceCwd: "/nest",
          print: (line) => output.push(line),
          printError: (line) => output.push(line),
          iconMode: "none",
          interactive: true,
          plan: async () => takenPlan(),
        },
        { ifTaken: "keep-both" },
      );
      expect(success).toBe(false);
      expect(output).toEqual([
        "Conflict: target-exists: Import destination already exists; merge/overwrite policy is not implicit [personal/nido]",
      ]);
    });

    test("says the replaced item is still in the trash when the transfer stopped", async () => {
      const output: string[] = [];
      const ok = await printExecutionResult(
        {
          status: "blocked",
          conflicts: [
            { code: "stale-target", message: "Transfer destination now exists", path: "x" },
          ],
          replaced: replacedEntry,
        },
        {
          print: (line) => output.push(line),
          printError: (line) => output.push(line),
          iconMode: "none",
        },
      );
      expect(ok).toBe(false);
      expect(output[0]).toBe("Moved `personal/nido` to trash");
    });

    test("a copy with --replace shows it in its plan and says what went to trash", async () => {
      const { success, output } = await move({}, "replace", "copy");
      expect(success).toBe(true);
      expect(output).toContain("Collision:    Move the existing item to trash first");
      const replaced = output.indexOf("Moved `personal/nido` to trash");
      expect(replaced).toBeGreaterThan(-1);
      expect(output[replaced + 1]).toStartWith("Copied: ");
    });

    test("says why Replace couldn't move the item there to trash", async () => {
      const output: string[] = [];
      const success = await runContentTransferCommand(
        "move",
        "projects/nido",
        "personal/nido",
        {
          rootPath: "/nest",
          sourceCwd: "/nest",
          print: (line) => output.push(line),
          printError: (line) => output.push(line),
          iconMode: "none",
          plan: async () => ({ ...movePlanWithLinks(), links: null, replacesTarget: true }),
          execute: async () => {
            throw new TrashError(
              "not-permitted",
              "Unable to move `personal/nido` to trash: you don't have the necessary permissions.",
            );
          },
        },
        { ifTaken: "replace" },
      );
      expect(success).toBe(false);
      expect(output).toEqual([
        "Unable to move `personal/nido` to trash: you don't have the necessary permissions.",
      ]);
    });

    test("a copy without a terminal says which flag to add", async () => {
      const { success, output } = await move({}, undefined, "copy");
      expect(success).toBe(false);
      expect(output).toEqual([
        "Unable to copy `projects/nido`: “nido” already exists in `personal`.",
        "Add `--keep-both` or `--replace`.",
      ]);
    });
  });

  test("a copy still shows its plan and asks first", async () => {
    const approvals: unknown[] = [];
    const asked: string[] = [];
    const output: string[] = [];
    const success = await runContentTransferCommand("copy", "notes.txt", "inbox/notes.txt", {
      rootPath: "/target",
      sourceCwd: "/source",
      print: (line) => output.push(line),
      printError: (line) => output.push(line),
      iconMode: "none",
      confirm: async (message) => {
        asked.push(message);
        return true;
      },
      plan: async () => readyPlan(),
      execute: async (_plan, approval) => {
        approvals.push(approval);
        return complete("copy");
      },
    });
    expect(success).toBe(true);
    expect(asked).toEqual(["Copy notes.txt to inbox/notes.txt?"]);
    expect(approvals).toEqual([
      { confirmed: true, planId: "plan-1", authority: "local-interactive" },
    ]);
    expect(output).toEqual([
      "Operation:    Copy",
      "Source:       notes.txt (File)",
      "Target:       inbox/notes.txt",
      "Entries:      1",
      "Bytes:        5",
      "Status:       Ready",
      "Collision:    Destination must not already exist",
      "",
      "Copied: notes.txt inbox/notes.txt",
      "Transfer ID: transfer-1",
      "Run `nido undo transfer-1` to undo it.",
    ]);
  });

  test("canceled interactive copy never executes", async () => {
    const output: string[] = [];
    let executed = false;
    const success = await runContentTransferCommand("copy", "notes.txt", "inbox/notes.txt", {
      rootPath: "/target",
      sourceCwd: "/source",
      print: (line) => output.push(line),
      printError: () => {},
      iconMode: "none",
      confirm: async () => false,
      plan: async () => readyPlan(),
      execute: async () => {
        executed = true;
        throw new Error("should not execute");
      },
    });
    expect(success).toBe(false);
    expect(executed).toBe(false);
    expect(output.slice(-2)).toEqual(["", "Transfer canceled. No filesystem changes were made."]);
  });

  test("--yes copies with explicit scripted authority, without asking", async () => {
    const approvals: unknown[] = [];
    const asked: string[] = [];
    const success = await runContentTransferCommand(
      "copy",
      "notes.txt",
      "inbox/notes.txt",
      {
        rootPath: "/target",
        sourceCwd: "/source",
        print: () => {},
        printError: () => {},
        iconMode: "none",
        confirm: async (message) => {
          asked.push(message);
          return false;
        },
        plan: async () => readyPlan(),
        execute: async (_plan, approval) => {
          approvals.push(approval);
          return complete("copy");
        },
      },
      { yes: true },
    );
    expect(success).toBe(true);
    expect(asked).toEqual([]);
    expect(approvals).toEqual([{ confirmed: true, planId: "plan-1", authority: "local-scripted" }]);
  });

  // Regression: from the filesystem's top folder, the source showed as `/notes.txt`, resolved
  // against the command's folder instead of its own.
  test("shows each path from its own folder when it runs from the filesystem's top", async () => {
    const top = parse(process.cwd()).root;
    const sourceRoot = join(top, "var/tmp");
    const output: string[] = [];
    const success = await runContentTransferCommand(
      "copy",
      join(sourceRoot, "notes.txt"),
      "inbox/notes.txt",
      {
        rootPath: top,
        print: (line) => output.push(line),
        printError: () => {},
        iconMode: "none",
        plan: async () => ({ ...readyPlan(), sourceRootPath: sourceRoot, targetRootPath: top }),
        execute: async () => ({
          status: "complete",
          id: "plan-1",
          operation: "copy",
          sourcePath: "notes.txt",
          targetPath: "inbox/notes.txt",
          auditPath: join(top, ".nido/audit/transfers/plan-1.json"),
          recovered: false,
          links: null,
          undo: { nestRootPath: top, fromOtherNest: false },
        }),
      },
      { yes: true },
    );
    expect(success).toBe(true);
    expect(output).toContain(`Target:       ${join(top, "inbox/notes.txt")}`);
    expect(output).toContain(`Copied: notes.txt ${join(top, "inbox/notes.txt")}`);
  });

  test("an interrupted transfer names the command that recovers it, in the Nest that holds it", async () => {
    const errors: string[] = [];
    const roots: string[] = [];
    const success = await runContentTransferCommand("move", "notes.txt", "inbox/notes.txt", {
      rootPath: "/target",
      sourceCwd: "/source",
      print: () => {},
      printError: (line) => errors.push(line),
      iconMode: "none",
      nestName: async (rootPath) => {
        roots.push(rootPath);
        return "work";
      },
      plan: async () => readyPlan("move"),
      execute: async () => ({
        status: "interrupted",
        id: "plan-1",
        message: "simulated failure",
        recovery: "required",
        transactionPath: "/target/.nido/transactions/transfers/plan-1.json",
      }),
      confirm: async () => true,
    });
    expect(success).toBe(false);
    // The Nest's folder, as `resolve` gives it: `C:\target` on Windows.
    expect(roots).toEqual([resolve("/target")]);
    expect(errors).toContain("  Recovery is required: run `nido recover plan-1 --nest work`.");
  });
});

const unfinished: UnfinishedTransfer = {
  id: "plan-1",
  operation: "move",
  sourcePath: "notes",
  targetPath: "archive/notes",
  startedAt: "2026-11-21T22:53:00.000Z",
  recovery: "finish",
  running: false,
};

function recoverDeps(
  output: string[],
  overrides: Partial<Parameters<typeof runRecoverCommand>[1]>,
) {
  return {
    nestRootPath: "/nest",
    print: (line: string) => output.push(line),
    printError: (line: string) => output.push(line),
    iconMode: "ascii" as const,
    timeZone: "UTC",
    nestName: async () => "work",
    ...overrides,
  };
}

describe("nido recover", () => {
  test("without an ID lists the Nest's unfinished transfers", async () => {
    const output: string[] = [];
    const success = await runRecoverCommand(
      undefined,
      recoverDeps(output, { list: async () => ({ transfers: [unfinished], unreadable: [] }) }),
    );
    expect(success).toBe(true);
    expect(output).toEqual([
      "Unfinished transfers: 1",
      "",
      "Move  notes -> archive/notes",
      "  Transfer ID:  plan-1",
      "  Started:      Nov 21, 2026, 10:53:00 PM UTC",
      "  Recovery:     Finishes the move",
      "",
      "Run `nido recover <transfer ID>` to recover one.",
    ]);
  });

  test("marks a transfer that's still running, and says nothing of its recovery", async () => {
    const output: string[] = [];
    const running = { ...unfinished, id: "plan-2", running: true };
    const success = await runRecoverCommand(
      undefined,
      recoverDeps(output, {
        list: async () => ({ transfers: [unfinished, running], unreadable: [] }),
      }),
    );
    expect(success).toBe(true);
    expect(output.slice(6, 10)).toEqual([
      "",
      "Move  notes -> archive/notes  running",
      "  Transfer ID:  plan-2",
      "  Started:      Nov 21, 2026, 10:53:00 PM UTC",
    ]);
    expect(output[10]).toBe("");
  });

  test("with an undo's ID finishes that undo, saying each step and how to redo it", async () => {
    const output: string[] = [];
    const calls: string[] = [];
    const success = await runRecoverCommand(
      "undo-1",
      recoverDeps(output, {
        recoverUndo: async (nestRootPath, id) => {
          calls.push(`${nestRootPath}:${id}`);
          return {
            id,
            undid: "move-1",
            steps: [
              { action: "move", id: "move-2", from: "archive/notes.md", to: "inbox/notes.md" },
              { action: "restore", id: "restore-1", path: "archive/notes.md" },
            ],
          };
        },
        recover: async () => {
          throw new Error("not a transfer");
        },
      }),
    );
    expect(success).toBe(true);
    expect(calls).toEqual(["/nest:undo-1"]);
    expect(output).toEqual([
      "Moved `archive/notes.md` to `inbox/notes.md`",
      "Restored `archive/notes.md`",
      "Run `nido undo undo-1` to redo it.",
    ]);
  });

  test("lists the unfinished undos after the transfers, and marks one that is still running", async () => {
    const output: string[] = [];
    await runRecoverCommand(
      undefined,
      recoverDeps(output, {
        list: async () => ({ transfers: [], unreadable: [] }),
        listUndos: async () => ({
          undos: [
            {
              id: "undo-1",
              undoes: "move-1",
              startedAt: "2026-11-21T22:53:00.000Z",
              done: 1,
              total: 2,
              running: false,
            },
            {
              id: "undo-2",
              undoes: "move-2",
              startedAt: "2026-11-21T22:54:00.000Z",
              done: 0,
              total: 1,
              running: true,
            },
          ],
          unreadable: [],
        }),
      }),
    );
    expect(output).toEqual([
      "No unfinished transfers in this Nest.",
      "",
      "Unfinished undos: 2",
      "",
      "Undo  of move-1",
      "  Undo ID:      undo-1",
      "  Started:      Nov 21, 2026, 10:53:00 PM UTC",
      "  Done:         1 of 2 steps",
      "  Run `nido recover undo-1` to finish it.",
      "",
      "Undo  of move-2  running",
      "  Undo ID:      undo-2",
      "  Started:      Nov 21, 2026, 10:54:00 PM UTC",
      "  Done:         0 of 1 steps",
    ]);
  });

  test("says when the Nest has none", async () => {
    const output: string[] = [];
    expect(
      await runRecoverCommand(
        undefined,
        recoverDeps(output, { list: async () => ({ transfers: [], unreadable: [] }) }),
      ),
    ).toBe(true);
    expect(output).toEqual(["No unfinished transfers in this Nest."]);
  });

  test("lists a record it can't read as an error, and fails", async () => {
    const output: string[] = [];
    const success = await runRecoverCommand(
      undefined,
      recoverDeps(output, {
        list: async () => ({
          transfers: [unfinished],
          unreadable: [
            {
              id: "plan-2",
              path: ".nido/transactions/transfers/plan-2.json",
              message: "Invalid transfer transaction: [\n  first issue",
            },
          ],
        }),
      }),
    );
    expect(success).toBe(false);
    expect(output[0]).toBe(
      "Unable to read transfer plan-2 (`.nido/transactions/transfers/plan-2.json`): Invalid transfer transaction: [",
    );
    expect(output).toContain("  Transfer ID:  plan-1");
  });

  test("with an ID recovers that transfer in this Nest", async () => {
    const output: string[] = [];
    const calls: string[] = [];
    const success = await runRecoverCommand(
      "plan-1",
      recoverDeps(output, {
        recover: async (nestRootPath, id) => {
          calls.push(`${nestRootPath}:${id}`);
          return {
            status: "complete",
            id,
            operation: "move",
            sourcePath: "notes",
            targetPath: "archive/notes",
            auditPath: "/nest/.nido/audit/transfers/plan-1.json",
            recovered: true,
            links: null,
            // A transfer finished by recovery can't be undone.
            undo: null,
          };
        },
      }),
    );
    expect(success).toBe(true);
    expect(calls).toEqual(["/nest:plan-1"]);
    expect(output[0]).toContain("Moved: notes -> archive/notes");
    expect(output.join("\n")).not.toContain("nido undo");
  });

  test("reports a copy rolled back as done", async () => {
    const output: string[] = [];
    const success = await runRecoverCommand(
      "plan-1",
      recoverDeps(output, {
        recover: async (_root, id) => ({
          status: "interrupted",
          id,
          message: "Interrupted transfer rolled back safely",
          recovery: "rolled-back",
          transactionPath: null,
        }),
      }),
    );
    expect(success).toBe(true);
    expect(output[0]).toContain("Rolled back: the transfer stopped while copying");
  });

  const kept = (path: string) => `Kept \`${path}\` because its original was changed or moved.`;

  test("names each file a rollback kept", async () => {
    const output: string[] = [];
    const keptPaths = ["box/big/a.md", "box/big/b.md"];
    const success = await runRecoverCommand(
      "plan-1",
      recoverDeps(output, {
        recover: async (_root, id) => ({
          status: "interrupted",
          id,
          message: "Interrupted transfer rolled back safely",
          recovery: "rolled-back",
          keptPaths,
          transactionPath: null,
        }),
      }),
    );
    expect(success).toBe(true);
    expect(output[0]).toBe("[OK] Rolled back: the transfer stopped while copying.");
    expect(output.slice(2)).toEqual(keptPaths.map(kept));
  });

  test("names each file kept by an undo that can't go on", async () => {
    const output: string[] = [];
    const message = "Unable to undo: `box/big` already exists in `Personal`.";
    const success = await runRecoverCommand(
      "undo-1",
      recoverDeps(output, {
        recoverUndo: async () => {
          throw new UndoError("refused", message, { keptPaths: ["box/big/a.md"] });
        },
      }),
    );
    expect(success).toBe(false);
    expect(output).toEqual([message, kept("box/big/a.md")]);
  });

  test("lists an undo it can't read as an error, and fails", async () => {
    const output: string[] = [];
    const success = await runRecoverCommand(
      undefined,
      recoverDeps(output, {
        list: async () => ({ transfers: [], unreadable: [] }),
        listUndos: async () => ({
          undos: [],
          unreadable: [
            {
              id: "undo-1",
              path: ".nido/transactions/undos/undo-1.json",
              message: "Invalid undo transaction: [\n  first issue",
            },
          ],
        }),
      }),
    );
    expect(success).toBe(false);
    expect(output).toEqual([
      "No unfinished transfers in this Nest.",
      "Unable to read undo undo-1 (`.nido/transactions/undos/undo-1.json`): Invalid undo transaction: [",
    ]);
  });

  test("fails with Core's reason when it can't recover", async () => {
    const output: string[] = [];
    const success = await runRecoverCommand(
      "nope",
      recoverDeps(output, {
        recover: async () => {
          throw new Error(`Unable to recover "nope": it isn't a transfer ID.`);
        },
      }),
    );
    expect(success).toBe(false);
    expect(output).toEqual([`Unable to recover "nope": it isn't a transfer ID.`]);
  });
});
