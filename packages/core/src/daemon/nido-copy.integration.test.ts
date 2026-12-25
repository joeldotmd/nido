import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTALLED_COPY_MARKER, nidoCopyAt } from "./nido-copy.js";

const roots: string[] = [];

async function root(): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), "nido-copy-")));
  roots.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("nidoCopyAt", () => {
  test("a folder with the installed marker is installed; any other is a checkout", async () => {
    const base = await root();
    const installed = join(base, "abc123");
    const checkout = join(base, "checkout");
    await mkdir(installed);
    await mkdir(checkout);
    await writeFile(join(installed, INSTALLED_COPY_MARKER), "");
    expect(await nidoCopyAt(installed)).toEqual({ folder: installed, installed: true });
    expect(await nidoCopyAt(checkout)).toEqual({ folder: checkout, installed: false });
  });

  test("names the real folder behind a symlink", async () => {
    const base = await root();
    const version = join(base, "abc123");
    await mkdir(version);
    await writeFile(join(version, INSTALLED_COPY_MARKER), "");
    const current = join(base, "current");
    try {
      // "junction" needs no special rights on Windows, and other systems ignore it.
      await symlink(version, current, "junction");
    } catch {
      return; // This system can't make a symlink here.
    }
    expect(await nidoCopyAt(current)).toEqual({ folder: version, installed: true });
  });

  test("a marker that isn't a file doesn't make a copy installed", async () => {
    const base = await root();
    await mkdir(join(base, INSTALLED_COPY_MARKER));
    expect(await nidoCopyAt(base)).toEqual({ folder: base, installed: false });
  });
});
