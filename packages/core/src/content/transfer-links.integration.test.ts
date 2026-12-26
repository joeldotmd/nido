import { afterEach, describe, expect, test } from "bun:test";
import {
  chmod,
  chown,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  executeContentTransfer,
  listUnfinishedTransfers,
  planContentTransfer,
  recoverContentTransfer,
} from "./transfer.js";
import type {
  ContentTransferOptions,
  ContentTransferPlan,
  ContentTransferPlanOptions,
} from "./transfer-types.js";

const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

type Files = Record<string, string>;

async function nestWith(files: Files): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nido-transfer-links-"));
  made.push(root);
  await mkdir(join(root, ".nido"));
  await mkdir(join(root, "personal"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

/** Every file's text but Nido's own, by path. */
async function texts(root: string): Promise<Files> {
  const found: Files = {};
  const walk = async (folder: string) => {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      if (entry.name === ".nido") continue;
      const path = folder === "." ? entry.name : `${folder}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else found[path] = await readFile(join(root, path), "utf8");
    }
  };
  await walk(".");
  return found;
}

const NEST: Files = {
  "index.md":
    "# Index\r\n\r\n[[projects/nido/plan|The plan]] and [notes](projects/nido/notes.md)\r\n",
  "other.md": "﻿[[projects/nido/plan]]\n",
  "concepts/a.md": "A\n",
  "projects/nido/plan.md": "[a](../../concepts/a.md) [[projects/nido/notes]]\n",
  "projects/nido/notes.md": "Notes\n",
};

async function plan(
  root: string,
  source = "projects/nido",
  target = "personal/nido",
  options: ContentTransferPlanOptions = {},
): Promise<ContentTransferPlan> {
  const planned = await planContentTransfer("move", root, source, root, target, options);
  expect(planned.conflicts).toEqual([]);
  return planned;
}

function run(planned: ContentTransferPlan, options: ContentTransferOptions = {}) {
  return executeContentTransfer(
    planned,
    { confirmed: true, planId: planned.id, authority: "local-scripted" },
    options,
  );
}

const MOVED: Files = {
  "index.md":
    "# Index\r\n\r\n[[personal/nido/plan|The plan]] and [notes](personal/nido/notes.md)\r\n",
  "other.md": "﻿[[personal/nido/plan]]\n",
  "concepts/a.md": "A\n",
  "personal/nido/plan.md": "[a](../../concepts/a.md) [[personal/nido/notes]]\n",
  "personal/nido/notes.md": "Notes\n",
};

describe("a move updates links", () => {
  test("every planned edit is made, keeping line endings and a BOM", async () => {
    const root = await nestWith(NEST);
    const result = await run(await plan(root));
    expect(result.status).toBe("complete");
    expect(await texts(root)).toEqual(MOVED);
    expect(await listUnfinishedTransfers(root)).toEqual({ transfers: [], unreadable: [] });
  });

  test.skipIf(process.platform === "win32")("an edited file keeps its mode", async () => {
    const root = await nestWith(NEST);
    await chmod(join(root, "index.md"), 0o640);
    await run(await plan(root));
    expect((await stat(join(root, "index.md"))).mode & 0o777).toBe(0o640);
  });

  test("a file made read-only after the plan keeps its bytes and is listed as not updated", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    await chmod(join(root, "index.md"), 0o444);
    const result = await run(planned);
    if (result.status !== "complete") throw new Error(result.status);
    expect(result.links!.skipped).toEqual([
      expect.objectContaining({ path: "index.md", reason: "unwritable" }),
    ]);
    expect((await texts(root))["index.md"]).toBe(NEST["index.md"]);
    expect((await stat(join(root, "index.md"))).mode & 0o222).toBe(0);
  });

  // Giving a file to another account takes root.
  test.skipIf(process.getuid?.() !== 0)("an edited file keeps its owner and group", async () => {
    const root = await nestWith(NEST);
    await chown(join(root, "index.md"), 1234, 5678);
    await run(await plan(root));
    const after = await stat(join(root, "index.md"));
    expect([after.uid, after.gid]).toEqual([1234, 5678]);
  });

  test("the result and the audit record count the links and name each edited file", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    const result = await run(planned);
    if (result.status !== "complete") throw new Error(result.status);
    expect(result.links!.skipped).toEqual([]);
    expect(result.links!.edited.map((file) => [file.editPath, file.links])).toEqual([
      ["index.md", 2],
      ["other.md", 1],
      ["personal/nido/plan.md", 1],
    ]);
    const audit = JSON.parse(await readFile(result.auditPath, "utf8"));
    expect(audit.links).toEqual({
      updated: 4,
      planned: 4,
      edited: [
        { nest: "same", path: "index.md", links: 2 },
        { nest: "same", path: "other.md", links: 1 },
        { nest: "same", path: "personal/nido/plan.md", links: 1 },
      ],
      skipped: [],
    });
  });

  test("a move and its opposite leave every file as it was", async () => {
    const root = await nestWith(NEST);
    await run(await plan(root));
    await run(await plan(root, "personal/nido", "projects/nido"));
    expect(await texts(root)).toEqual({ ...NEST });
  });

  test("a single file and a rename update links too", async () => {
    const root = await nestWith(NEST);
    await run(await plan(root, "projects/nido/notes.md", "projects/nido/journal.md"));
    const after = await texts(root);
    expect(after["index.md"]).toContain("[notes](projects/nido/journal.md)");
    expect(after["projects/nido/plan.md"]).toContain("[[projects/nido/journal]]");
  });

  test("copying projects/nido edits only the copied plan.md and records its path in the audit", async () => {
    const root = await nestWith(NEST);
    const copy = await planContentTransfer("copy", root, "projects/nido", root, "personal/nido");
    expect(copy.links!.files.every((file) => file.movesWithSource)).toBe(true);
    const result = await executeContentTransfer(copy, {
      confirmed: true,
      planId: copy.id,
      authority: "local-scripted",
    });
    if (result.status !== "complete") throw new Error(result.status);
    expect(result.links!.edited.map((file) => file.editPath)).toEqual(["personal/nido/plan.md"]);
    expect(JSON.parse(await readFile(result.auditPath, "utf8")).links).toMatchObject({
      edited: [{ path: "personal/nido/plan.md" }],
    });
    const after = await texts(root);
    for (const [path, text] of Object.entries(NEST)) expect(after[path]).toBe(text);
    expect(after["personal/nido/plan.md"]).toContain("[[personal/nido/notes]]");
  });
});

describe("a copied file that changes", () => {
  test("a copied file edited after the preview stops the copy, naming the copy", async () => {
    const root = await nestWith(NEST);
    const copy = await planContentTransfer("copy", root, "projects/nido", root, "personal/nido");
    await writeFile(join(root, "projects/nido/plan.md"), "[a](../../concepts/a.md) changed\n");
    const result = await run(copy);
    expect(result).toMatchObject({
      status: "blocked",
      conflicts: expect.arrayContaining([
        {
          code: "stale-links",
          message:
            "A file that has links pending updates changed after the preview. Run the copy again to see the new changes.",
          path: "projects/nido/plan.md",
          reason: "links-changed",
        },
      ]),
    });
    expect((await texts(root))["personal/nido/plan.md"]).toBeUndefined();
  });
});

describe("links left as written", () => {
  test("--leave-links-in leaves a file's links and lists those that break", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root, undefined, undefined, {
      leaveLinksIn: [join(root, "index.md")],
    });
    expect(planned.links!.files.map((file) => file.path)).toEqual([
      "other.md",
      "projects/nido/plan.md",
    ]);
    expect(planned.links!.breaking).toEqual([
      {
        nestRootPath: root,
        path: "index.md",
        line: 3,
        link: "[[projects/nido/plan|The plan]]",
        reason: "left",
      },
      {
        nestRootPath: root,
        path: "index.md",
        line: 3,
        link: "[notes](projects/nido/notes.md)",
        reason: "left",
      },
    ]);
    await run(planned);
    const after = await texts(root);
    expect(after["index.md"]).toBe(NEST["index.md"]!);
    expect(after["other.md"]).toBe(MOVED["other.md"]!);
  });

  test("a folder named with --leave-links-in covers the files in it, as they are before the move", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root, undefined, undefined, {
      leaveLinksIn: [join(root, "projects")],
    });
    expect(planned.links!.files.map((file) => file.path)).toEqual(["index.md", "other.md"]);
    expect(planned.links!.breaking.map((link) => [link.path, link.reason])).toEqual([
      ["projects/nido/plan.md", "left"],
    ]);
  });

  test("--leave-links leaves every link", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root, undefined, undefined, { leaveLinks: true });
    expect(planned.links!.files).toEqual([]);
    expect(planned.links!.breaking).toHaveLength(4);
    const result = await run(planned);
    if (result.status !== "complete") throw new Error(result.status);
    expect(result.links).toEqual({ edited: [], skipped: [] });
    const after = await texts(root);
    expect(after["index.md"]).toBe(NEST["index.md"]!);
    expect(after["personal/nido/plan.md"]).toBe(NEST["projects/nido/plan.md"]!);
  });
});

describe("files that change", () => {
  test("names a missing file whose links would be updated", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    await rm(join(root, "other.md"));
    expect(await run(planned)).toMatchObject({
      status: "blocked",
      conflicts: [{ code: "stale-links", path: "other.md", reason: "links-missing" }],
    });
  });

  test("a file edited after the preview stops the move before anything changes", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    await writeFile(join(root, "other.md"), "﻿[[projects/nido/plan]] changed\n");
    const result = await run(planned);
    expect(result).toEqual({
      status: "blocked",
      conflicts: [
        {
          code: "stale-links",
          reason: "links-changed",
          message:
            "A file that has links pending updates changed after the preview. Run the move again to see the new changes.",
          path: "other.md",
        },
      ],
    });
    expect(await texts(root)).toEqual({
      ...NEST,
      "other.md": "﻿[[projects/nido/plan]] changed\n",
    });
  });

  test("a file edited while the move runs gets its edits worked out again", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    let edited = false;
    const result = await run(planned, {
      fs: {
        ...nodeFileSystem,
        async removeFile(path) {
          await nodeFileSystem.removeFile(path);
          if (edited) return;
          edited = true;
          await writeFile(join(root, "index.md"), `${NEST["index.md"]}[[projects/nido/notes]]\n`);
        },
      },
    });
    expect(result.status).toBe("complete");
    expect((await texts(root))["index.md"]).toBe(`${MOVED["index.md"]}[[personal/nido/notes]]\n`);
    if (result.status !== "complete") return;
    expect(result.links!.edited.find((file) => file.path === "index.md")!.links).toBe(3);
  });
});

describe("a move stopped during its link step", () => {
  const failOnce = (match: (path: string) => boolean) => {
    let failed = false;
    return {
      ...nodeFileSystem,
      async rename(from: string, to: string) {
        if (!failed && match(to)) {
          failed = true;
          throw new Error("simulated link update interruption");
        }
        await nodeFileSystem.rename(from, to);
      },
    };
  };

  test("is finished by recovery, and recovering again finds nothing to do", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    const result = await run(planned, { fs: failOnce((path) => path.endsWith("other.md")) });
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    // The move itself is done; one file's links aren't.
    expect((await texts(root))["other.md"]).toBe(NEST["other.md"]!);
    expect((await listUnfinishedTransfers(root)).transfers).toMatchObject([
      { id: planned.id, recovery: "finish" },
    ]);

    const recovered = await recoverContentTransfer(root, planned.id);
    expect(recovered).toMatchObject({ status: "complete", recovered: true });
    expect(await texts(root)).toEqual(MOVED);
    await expect(recoverContentTransfer(root, planned.id)).rejects.toThrow(
      "this Nest has no unfinished transfer with that ID",
    );
  });

  test("a file written but not yet recorded isn't edited twice", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    let failed = false;
    const result = await run(planned, {
      fs: {
        ...nodeFileSystem,
        async appendText(path, content) {
          if (!failed && content.includes('"linkOutcome"')) {
            failed = true;
            throw new Error("simulated crash after a link edit");
          }
          await nodeFileSystem.appendText(path, content);
        },
      },
    });
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });

    const recovered = await recoverContentTransfer(root, planned.id);
    if (recovered.status !== "complete") throw new Error(recovered.status);
    expect(await texts(root)).toEqual(MOVED);
    expect(recovered.links!.edited.map((file) => [file.editPath, file.links])).toEqual([
      ["index.md", 2],
      ["other.md", 1],
      ["personal/nido/plan.md", 1],
    ]);
  });

  test("a moved file whose links were updated still passes recovery's check", async () => {
    const root = await nestWith(NEST);
    const planned = await plan(root);
    const moved = join(root, "personal", "nido", "plan.md");
    // Fails saving the record once the moved file holds its new links, so recovery finds it so.
    const result = await run(planned, {
      fs: failOnce(
        (path) =>
          path.endsWith(`${planned.id}.json`) &&
          !path.includes("audit") &&
          existsSync(moved) &&
          readFileSync(moved, "utf8") === MOVED["personal/nido/plan.md"],
      ),
    });
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    const recovered = await recoverContentTransfer(root, planned.id);
    expect(recovered.status).toBe("complete");
    expect(await texts(root)).toEqual(MOVED);
  });
});
