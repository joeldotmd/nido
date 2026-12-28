import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  hostileFolder,
  type HostileFolder,
  linkProgram,
  temporaryLocatorEnv,
  useTemporaryHome,
} from "@nido/core/testing";

let base: string;
let nido: string;
let folder: HostileFolder;
let folderEnv: Record<string, string>;
let env: Record<string, string | undefined>;

async function homeWithTheme(name: string, theme: string): Promise<string> {
  const home = join(base, name);
  await mkdir(join(home, ".nido", "settings"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  await writeFile(
    join(home, ".nido", "settings", "settings.json"),
    JSON.stringify({ "appearance.theme": theme }),
  );
  return home;
}

async function run(
  args: string[],
  extraEnv: Record<string, string> = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const child = spawn(nido, args, { cwd: folder.path, env: { ...env, ...extraEnv } });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  await once(child, "close");
  return { code: child.exitCode, stdout, stderr };
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-start-folder-"));
  nido = await linkProgram(resolve(import.meta.dir, ".."), "nido", join(base, "bun"));

  const user = join(base, "user");
  const defaults = {
    ...temporaryLocatorEnv(user),
    XDG_CONFIG_HOME: join(user, ".config"),
    APPDATA: join(user, "AppData", "Roaming"),
  };
  await useTemporaryHome(defaults, await homeWithTheme("home", "nido-light"));
  env = { ...process.env, ...defaults, XDG_CONFIG_HOME: undefined, APPDATA: undefined };

  const other = temporaryLocatorEnv(join(base, "other"));
  await useTemporaryHome(other, await homeWithTheme("other-home", "nido-dark"));
  folderEnv = other;
  folder = await hostileFolder(join(base, "folder"), other);
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("nido in a folder with its own Bun files", () => {
  test("runs nothing from the folder, and keeps its output", async () => {
    expect(await run(["settings", "get", "appearance.theme"])).toEqual({
      code: 0,
      stdout: '"nido-light"\n',
      stderr: "",
    });
    expect(folder.preloadRan()).toBe(false);
  });

  test("keeps the exit code of a command that fails", async () => {
    expect((await run(["not-a-command"])).code).toBe(1);
  });

  test("still reads the shell's variables", async () => {
    expect((await run(["settings", "get", "appearance.theme"], folderEnv)).stdout).toBe(
      '"nido-dark"\n',
    );
  });
});
