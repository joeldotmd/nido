import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { runAdoptCommand, runUnregisterCommand, type NestsCommandDeps } from "./nests.js";

// Test the terminal check, slug confirmation, `--dry-run` and output for adoption and
// unregistration. Neither command may change the folder or Home list before confirmation. Refusals
// must write nothing. Core's checks are in `nests/registry.integration.test.ts`.

const ME = process.getuid?.() ?? null;
const notWindows = test.skipIf(process.platform === "win32");

let root = "";
let home = "";
let folder = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-nests-"));
  home = join(root, "home");
  folder = join(home, "nests", "demo");
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), JSON.stringify({ version: 1, nests: [] }));
  await mkdir(join(folder, "inbox"), { recursive: true });
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Run = { out: string[]; err: string[]; exitCode: number; asked: string[] };

function deps(run: Run, overrides: Partial<NestsCommandDeps> = {}): NestsCommandDeps {
  return {
    env,
    cwd: folder,
    callerId: ME,
    interactive: true,
    ask: async (message) => {
      run.asked.push(message);
      return "demo";
    },
    print: (line) => run.out.push(line),
    printError: (line) => run.err.push(line),
    setExitCode: (code) => {
      run.exitCode = code;
    },
    ...overrides,
  };
}

async function adopt(
  args: { folder?: string; name?: string; slug?: string; dryRun?: boolean } = {},
  overrides: Partial<NestsCommandDeps> = {},
): Promise<Run> {
  const run: Run = { out: [], err: [], exitCode: 0, asked: [] };
  const { folder: target, ...options } = args;
  await runAdoptCommand(target, options, deps(run, overrides));
  return run;
}

async function unregister(
  name: string,
  options: { dryRun?: boolean } = {},
  overrides: Partial<NestsCommandDeps> = {},
): Promise<Run> {
  const run: Run = { out: [], err: [], exitCode: 0, asked: [] };
  await runUnregisterCommand(name, options, deps(run, overrides));
  return run;
}

const homeNests = async () =>
  JSON.parse(await readFile(join(home, ".nido", "home.json"), "utf8")).nests;
const folderNames = async () => (await readdir(folder)).sort();

describe("nido nest adopt", () => {
  test("adopts the folder once the owner types its slug", async () => {
    const run = await adopt({ name: "Demo" });
    expect(run.exitCode).toBe(0);
    expect(run.asked).toEqual(["Type the Nest's slug, demo, to adopt it"]);
    expect(run.out.at(-1)).toBe(`Adopted ${folder} as the Nest demo.`);
    expect(await homeNests()).toEqual([
      expect.objectContaining({ slug: "demo", path: "nests/demo" }),
    ]);
    expect(await folderNames()).toEqual([".nido", "archive", "inbox"]);
  });

  test("--dry-run lists a missing archive/, writes nothing, and asks nothing", async () => {
    const run = await adopt({ dryRun: true });
    expect(run.exitCode).toBe(0);
    expect(run.asked).toEqual([]);
    expect(run.out).toContain("  archive/");
    expect(run.out).toContain("  .nido/nest.json");
    expect(run.out).toContain("Uses `inbox/`, which is there already.");
    expect(run.out.at(-1)).toBe("Dry run: nothing was written.");
    expect(await folderNames()).toEqual(["inbox"]);
    expect(await homeNests()).toEqual([]);
  });

  test("--dry-run names an existing Archive/ as the one it uses", async () => {
    await mkdir(join(folder, "Archive"));
    const run = await adopt({ dryRun: true });
    expect(run.out).toContain("Uses `Archive/`, which is there already.");
    expect(run.out).not.toContain("  archive/");
  });

  test("says which flags a kept nest.json doesn't take, before and after", async () => {
    const kept = {
      version: 1,
      id: "0190f5a0-0000-7000-8000-0000000000ff",
      displayName: "Personal",
      purpose: "personal",
    };
    await mkdir(join(folder, ".nido"));
    await writeFile(join(folder, ".nido", "nest.json"), JSON.stringify(kept));
    const lines = [
      'Keeps the existing name "Personal"; `--name` isn\'t applied.',
      'Keeps the existing purpose "personal"; `--purpose` isn\'t applied.',
    ];

    const run: Run = { out: [], err: [], exitCode: 0, asked: [] };
    await runAdoptCommand(undefined, { name: "Demo", purpose: "work" }, deps(run));
    expect(run.exitCode).toBe(0);
    const adopted = run.out.findIndex((line) => line.startsWith("Adopted "));
    expect(run.out.slice(0, adopted)).toEqual(expect.arrayContaining(lines));
    expect(run.out.slice(adopted + 1)).toEqual(lines);
    expect(JSON.parse(await readFile(join(folder, ".nido", "nest.json"), "utf8"))).toEqual(kept);
  });

  test("without a terminal, says what to run and writes nothing", async () => {
    const run = await adopt({ name: "Demo" }, { interactive: false });
    expect(run.exitCode).toBe(1);
    expect(run.err).toEqual([
      `Unable to adopt \`${folder}\`: this needs your confirmation. Run \`nido nest adopt ${folder} --name "Demo"\` in a terminal.`,
    ]);
    expect(await folderNames()).toEqual(["inbox"]);
  });

  test("a wrong slug, or none, writes nothing", async () => {
    for (const answer of ["notes", null]) {
      const run = await adopt({}, { ask: async () => answer });
      expect(run.exitCode).toBe(1);
      expect(run.err).toEqual(["Nothing was written: that isn't the Nest's slug, `demo`."]);
    }
    expect(await folderNames()).toEqual(["inbox"]);
    expect(await homeNests()).toEqual([]);
  });

  test("refuses a folder outside nests/, and a slug that's taken, writing nothing", async () => {
    await mkdir(join(home, "elsewhere"));
    const outside = await adopt({ folder: join(home, "elsewhere") });
    expect(outside.err[0]).toContain("for now, a Nest's folder must be in");
    expect(await readdir(join(home, "elsewhere"))).toEqual([]);

    await writeFile(
      join(home, ".nido", "home.json"),
      JSON.stringify({
        version: 1,
        nests: [{ id: "0190f5a0-0000-7000-8000-0000000000cc", slug: "demo", path: "nests/demo" }],
      }),
    );
    const taken = await adopt();
    expect(taken.exitCode).toBe(1);
    expect(taken.err).toEqual([
      `Unable to adopt \`${folder}\`: the Home already has a Nest named \`demo\`.`,
    ]);
    expect(await folderNames()).toEqual(["inbox"]);
  });

  test("refuses when the saved Home has no home.json, writing nothing", async () => {
    await rm(join(home, ".nido", "home.json"));
    const run = await adopt();
    expect(run.exitCode).toBe(1);
    expect(run.err[0]).toContain("Unable to find your Home at");
    expect(await folderNames()).toEqual(["inbox"]);
  });

  notWindows("refuses an account that doesn't own the Home, writing nothing", async () => {
    const run = await adopt({}, { callerId: ME! + 1 });
    expect(run.exitCode).toBe(1);
    expect(run.asked).toEqual([]);
    expect(run.err).toEqual([
      "Unable to change the Home's Nest list: only the Home's owner account can do this.",
    ]);
    expect(await folderNames()).toEqual(["inbox"]);
  });

  notWindows("--dry-run by another account puts the refusal first, then the list", async () => {
    const run = await adopt({ dryRun: true }, { callerId: ME! + 1 });
    expect(run.exitCode).toBe(0);
    expect(run.out[0]).toBe(
      "A real run would be refused: only the Home's owner account can do this.",
    );
    expect(run.out[1]).toBe(`Adopting ${folder} as a Nest`);
    expect(await folderNames()).toEqual(["inbox"]);
  });
});

describe("nido nest unregister", () => {
  test("takes the Nest off the list once the owner types its slug, keeping its files", async () => {
    await adopt();
    const dry = await unregister("demo", { dryRun: true });
    expect(dry.out.at(-1)).toBe("Dry run: nothing was written.");
    expect(await homeNests()).toHaveLength(1);

    const run = await unregister("Demo");
    expect(run.exitCode).toBe(0);
    expect(run.asked).toEqual(["Type the Nest's slug, demo, to take it off the list"]);
    expect(run.out.at(-1)).toBe("demo is off your Home's list. Its folder is as it was.");
    expect(await homeNests()).toEqual([]);
    expect(await folderNames()).toEqual([".nido", "archive", "inbox"]);
  });

  test("without a terminal, or with a wrong slug, changes nothing", async () => {
    await adopt();
    const noTerminal = await unregister("demo", {}, { interactive: false });
    expect(noTerminal.err).toEqual([
      "Unable to unregister `demo`: this needs your confirmation. Run `nido nest unregister demo` in a terminal.",
    ]);
    const wrong = await unregister("demo", {}, { ask: async () => "other" });
    expect(wrong.exitCode).toBe(1);
    expect(await homeNests()).toHaveLength(1);
  });
});
