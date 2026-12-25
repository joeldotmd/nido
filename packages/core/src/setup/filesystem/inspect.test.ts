import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import { createId } from "../../utils/id.js";
import { normalizeVirtualPath } from "../test-helpers.js";
import { inspectHomeTarget } from "./inspect.js";

describe("inspectHomeTarget with fake filesystem", () => {
  function createFakeFs(options?: {
    files?: Record<string, string>;
    directories?: string[];
    symlinks?: string[];
    unwritable?: string[];
  }): FileSystem & { readdirCalls: string[] } {
    const files = new Map<string, string>(
      Object.entries(options?.files ?? {}).map(([path, content]) => [
        normalizeVirtualPath(path),
        content,
      ]),
    );
    const dirs = new Set<string>((options?.directories ?? ["/"]).map(normalizeVirtualPath));
    const symlinks = new Set<string>((options?.symlinks ?? []).map(normalizeVirtualPath));
    const unwritable = new Set<string>((options?.unwritable ?? []).map(normalizeVirtualPath));
    const readdirCalls: string[] = [];

    return {
      readdirCalls,
      async stat(path: string) {
        const p = normalizeVirtualPath(path);
        if (symlinks.has(p)) return { kind: "symlink" };
        if (files.has(p)) return { kind: "file" };
        if (dirs.has(p)) return { kind: "directory" };
        return null;
      },
      async readText(path: string) {
        const p = normalizeVirtualPath(path);
        const content = files.get(p);
        if (content === undefined) throw new Error(`ENOENT: ${p}`);
        return content;
      },
      async writeText(path: string, content: string) {
        files.set(normalizeVirtualPath(path), content);
      },
      async mkdir(path: string) {
        dirs.add(normalizeVirtualPath(path));
      },
      async readdir(path: string) {
        const p = normalizeVirtualPath(path);
        readdirCalls.push(p);
        const entries = new Set<string>();
        for (const f of files.keys()) {
          if (f.startsWith(p + "/")) {
            const rest = f.slice(p.length + 1);
            const segment = rest.split("/")[0];
            if (segment) entries.add(segment);
          }
        }
        for (const d of dirs) {
          if (d.startsWith(p + "/") && d !== p) {
            const rest = d.slice(p.length + 1);
            const segment = rest.split("/")[0];
            if (segment) entries.add(segment);
          }
        }
        return Array.from(entries);
      },
      async rename(from: string, to: string) {
        const f = normalizeVirtualPath(from);
        const t = normalizeVirtualPath(to);
        const val = files.get(f);
        if (val !== undefined) {
          files.delete(f);
          files.set(t, val);
        }
      },
      async remove(path: string) {
        files.delete(normalizeVirtualPath(path));
        dirs.delete(normalizeVirtualPath(path));
      },
      async isWritable(path: string) {
        return !unwritable.has(normalizeVirtualPath(path));
      },
    };
  }

  test("classifies missing target", async () => {
    const fs = createFakeFs({ directories: ["/home/user"] });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("missing");
    expect(facts.writable).toBe(true);
  });

  test("classifies empty target", async () => {
    const fs = createFakeFs({ directories: ["/home/user", "/home/user/nido"] });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("empty");
  });

  test("classifies valid nido target with home.json", async () => {
    const validMarker = {
      version: 1,
      nests: [
        {
          id: createId(),
          slug: "my-nest",
          path: "nests/my-nest",
        },
      ],
    };
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify(validMarker),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("valid-nido");
    expect(facts.existingHomeMarker).toEqual(validMarker);
  });

  test("classifies home marker {} as not valid-nido (partial-nido)", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify({}),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies home marker with wrong version as not valid-nido (partial-nido)", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify({ version: 2, nests: [] }),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies home marker with invalid Nest UUID as not valid-nido (partial-nido)", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify({
          version: 1,
          nests: [{ id: "not-a-uuidv7" }],
        }),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies home marker with missing slug as not valid-nido (partial-nido)", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify({
          version: 1,
          nests: [{ id: createId(), path: "nests/my-nest" }],
        }),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies home marker with missing path as not valid-nido (partial-nido)", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify({
          version: 1,
          nests: [{ id: createId(), slug: "my-nest" }],
        }),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies home marker with mismatched slug and path as not valid-nido (partial-nido)", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/home.json": JSON.stringify({
          version: 1,
          nests: [{ id: createId(), slug: "my-nest", path: "nests/other-nest" }],
        }),
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies partial nido target with .nido but invalid/missing home.json", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido", "/home/user/nido/.nido"],
      files: {
        "/home/user/nido/.nido/broken.txt": "not home marker",
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("partial-nido");
  });

  test("classifies non-nido target", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/nido"],
      files: {
        "/home/user/nido/some-file.txt": "hello",
      },
    });
    const facts = await inspectHomeTarget(fs, "/home/user/nido");
    expect(facts.status).toBe("non-nido");
  });

  test("classifies conflict when target is file or symlink", async () => {
    const fsFile = createFakeFs({
      directories: ["/home/user"],
      files: { "/home/user/nido": "not a directory" },
    });
    const factsFile = await inspectHomeTarget(fsFile, "/home/user/nido");
    expect(factsFile.status).toBe("conflict");

    const fsSymlink = createFakeFs({
      directories: ["/home/user"],
      symlinks: ["/home/user/nido"],
    });
    const factsSymlink = await inspectHomeTarget(fsSymlink, "/home/user/nido");
    expect(factsSymlink.status).toBe("conflict");
  });

  test("detects unwritable target and parent git repository", async () => {
    const fs = createFakeFs({
      directories: ["/git-repo", "/git-repo/.git", "/git-repo/sub"],
      unwritable: ["/git-repo/sub"],
    });
    const facts = await inspectHomeTarget(fs, "/git-repo/sub/nido");
    expect(facts.status).toBe("missing");
    expect(facts.writable).toBe(false);
    expect(facts.parentGitPath).toBe(resolve("/git-repo"));
  });

  test("never enumerates sibling directories outside home", async () => {
    const fs = createFakeFs({
      directories: ["/home/user", "/home/user/other-dir", "/home/user/nido"],
      files: { "/home/user/other-file.txt": "data" },
    });
    await inspectHomeTarget(fs, "/home/user/nido");
    expect(fs.readdirCalls).not.toContain("/home/user");
  });
});
