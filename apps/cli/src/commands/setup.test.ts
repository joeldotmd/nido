import { describe, expect, it } from "bun:test";
import { runSetupCommand } from "./setup.js";
import { choiceAnswer } from "../prompts/prompt-answers.js";
import { buildApproval, type SetupFileSystem } from "@nido/core";
import {
  createNoTerminalPromptPort,
  type SetupCommandDeps,
  type SetupOptions,
  type SetupPromptPort,
} from "../prompts/setup-prompts.js";

// The locator written by the older Nido, which also claims `nido.home-locator.v1`.
const OLDER_NIDO_LOCATOR =
  '{"home_path":"/home/user/nido","schema":"nido.home-locator.v1","version":1}';

function mockSelection<T extends string>(options: readonly { value: T }[], value: string): T {
  const selected = choiceAnswer(value, options);
  if (selected === null) throw new Error(`The mocked prompt offers no "${value}"`);
  return selected;
}

describe("CLI Command: buildApproval", () => {
  it("builds a valid SetupApproval object with confirmed = true and acknowledged findings", () => {
    const approval = buildApproval(["finding-1"]);

    expect(approval.confirmed).toBe(true);
    expect(approval.acknowledgedFindings).toEqual(["finding-1"]);
    expect(approval.resolutions).toEqual({});
  });

  it("builds approval with default empty findings and resolutions", () => {
    const approval = buildApproval();

    expect(approval.confirmed).toBe(true);
    expect(approval.acknowledgedFindings).toEqual([]);
    expect(approval.resolutions).toEqual({});
  });

  it("builds approval with custom resolutions", () => {
    const approval = buildApproval(["finding-1"], { "finding-1": "replace-with-nido" });

    expect(approval.confirmed).toBe(true);
    expect(approval.acknowledgedFindings).toEqual(["finding-1"]);
    expect(approval.resolutions).toEqual({ "finding-1": "replace-with-nido" });
  });
});

describe("CLI Command: runSetupCommand", () => {
  function normalizeVirtualPath(path: string): string {
    const normalized = path
      .replace(/\\/g, "/")
      .replace(/^[A-Za-z]:/, "")
      .replace(/\/+$/, "");
    return normalized || "/";
  }

  function createFakeFs(options?: {
    files?: Record<string, string>;
    directories?: string[];
  }): SetupFileSystem {
    const files = new Map<string, string>(
      Object.entries(options?.files ?? {}).map(([path, content]) => [
        normalizeVirtualPath(path),
        content,
      ]),
    );
    const dirs = new Set<string>((options?.directories ?? ["/"]).map(normalizeVirtualPath));
    return {
      async stat(path: string) {
        const p = normalizeVirtualPath(path);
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
        const content = files.get(normalizeVirtualPath(from));
        if (content !== undefined) {
          files.delete(normalizeVirtualPath(from));
          files.set(normalizeVirtualPath(to), content);
        }
      },
      async remove(path: string) {
        files.delete(normalizeVirtualPath(path));
        dirs.delete(normalizeVirtualPath(path));
      },
      async isWritable() {
        return true;
      },
      async mkdirExclusive(path: string) {
        const p = normalizeVirtualPath(path);
        if (files.has(p) || dirs.has(p)) {
          throw Object.assign(new Error(`EEXIST: ${p}`), { code: "EEXIST" });
        }
        dirs.add(p);
      },
      async writeTextExclusive(path: string, content: string) {
        const p = normalizeVirtualPath(path);
        if (files.has(p) || dirs.has(p)) {
          throw Object.assign(new Error(`EEXIST: ${p}`), { code: "EEXIST" });
        }
        files.set(p, content);
      },
      async removeFile(path: string) {
        files.delete(normalizeVirtualPath(path));
      },
      async removeDirectory(path: string) {
        const p = normalizeVirtualPath(path);
        if ([...files.keys(), ...dirs].some((entry) => entry.startsWith(`${p}/`))) {
          throw Object.assign(new Error(`ENOTEMPTY: ${p}`), { code: "ENOTEMPTY" });
        }
        dirs.delete(p);
      },
      // No symlinks resolve in this file system: a path is its own real path.
      async realpath(path: string) {
        return normalizeVirtualPath(path);
      },
    };
  }

  it("stops when the user cancels at the first prompt", async () => {
    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async select<T extends string>() {
        return null;
      },
      async multiselect<T extends string>() {
        return null;
      },
      async confirm() {
        return null;
      },
    };

    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: () => {},
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("stopped");
  });

  it("fails instead of asking when there's no terminal, with nothing created", async () => {
    const printed: string[] = [];
    const fs = createFakeFs();
    const deps: SetupCommandDeps = {
      prompts: createNoTerminalPromptPort(),
      print: (line) => printed.push(line),
      fs,
    };

    expect(await runSetupCommand(deps)).toBe("failed");
    expect(printed).toEqual([
      "Setup asks questions, which need a terminal. Run `nido setup` in a terminal.",
    ]);
    expect(await fs.readdir("/")).toEqual([]);
  });

  it("fresh setup flow: completes without any diff prompts, asking only final proceed", async () => {
    const fs = createFakeFs();
    const confirmedPrompts: string[] = [];
    const daemonHomes: string[] = [];

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm(message: string) {
        confirmedPrompts.push(message);
        return true;
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
      installDaemon: async (homePath) => {
        daemonHomes.push(homePath);
      },
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("done");
    // Crucial: Only the final "Proceed with setup?" was asked. No diff prompt!
    expect(confirmedPrompts).toEqual(["Proceed with setup?"]);
    expect(printed.some((p) => p.includes("Nido Nest created successfully"))).toBe(true);
    expect(daemonHomes.map(normalizeVirtualPath)).toEqual(["/test/home/nido"]);
    expect(printed.some((p) => p.includes("Background monitor:") && p.includes("installed"))).toBe(
      true,
    );
  });

  it("saves the Home location, and a rerun works in that Home without asking for one", async () => {
    const fs = createFakeFs();
    const locatorPath = "/config/nido/home.json";
    const homeQuestions: string[] = [];
    const nestNames = ["first-nest", "second-nest"];
    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText(message: string) {
        homeQuestions.push(message);
        return "/test/home";
      },
      async nestText() {
        return nestNames.shift() ?? null;
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };
    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
      homeLocatorPath: locatorPath,
    };

    expect(await runSetupCommand(deps)).toBe("done");
    const saved = JSON.parse(await fs.readText(locatorPath));
    expect(saved.schema).toBe("nido.home-locator.v2");
    expect(normalizeVirtualPath(saved.homePath)).toBe("/test/home/nido");
    expect(printed.some((p) => p.includes("Saved as your Nido Home."))).toBe(true);

    printed.length = 0;
    expect(await runSetupCommand(deps)).toBe("done");
    expect(homeQuestions).toHaveLength(1);
    expect(printed[0]).toStartWith("Using your Nido Home:");
    expect(printed.some((p) => p.includes("Saved as your Nido Home."))).toBe(false);
    expect(await fs.stat("/test/home/nido/nests/second-nest")).toEqual({ kind: "directory" });
  });

  it("reruns in a saved Home whose folder isn't called nido", async () => {
    const fs = createFakeFs();
    const locatorPath = "/config/nido/home.json";
    const nestNames = ["first-nest", "second-nest", "third-nest"];
    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return nestNames.shift() ?? null;
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };
    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
      homeLocatorPath: locatorPath,
    };
    expect(await runSetupCommand(deps)).toBe("done");

    // The same Home, found at a folder with another name (as `--home` or "Find my Home" allow),
    // including one inside a folder that is itself called nido.
    const homeMetadata = await fs.readText("/test/home/nido/.nido/home.json");
    for (const [homePath, nest] of [
      ["/moved/home", "second-nest"],
      ["/x/nido/home", "third-nest"],
    ] as const) {
      const parts = homePath.split("/").filter(Boolean);
      for (let i = 1; i <= parts.length; i += 1) await fs.mkdir(`/${parts.slice(0, i).join("/")}`);
      await fs.mkdir(`${homePath}/.nido`);
      await fs.writeText(`${homePath}/.nido/home.json`, homeMetadata);
      await fs.writeText(locatorPath, JSON.stringify({ schema: "nido.home-locator.v2", homePath }));

      printed.length = 0;
      expect(await runSetupCommand(deps)).toBe("done");
      expect(printed.some((p) => p.includes("Setup execution was blocked"))).toBe(false);
      expect(await fs.stat(`${homePath}/nests/${nest}`)).toEqual({ kind: "directory" });
    }
  });

  it("uses the Home an older Nido's locator names, and rewrites the locator", async () => {
    const fs = createFakeFs();
    const locatorPath = "/config/nido/home.json";
    const homeQuestions: string[] = [];
    const nestNames = ["first-nest", "second-nest"];
    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText(message: string) {
        homeQuestions.push(message);
        return "/test/home";
      },
      async nestText() {
        return nestNames.shift() ?? null;
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };
    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
      homeLocatorPath: locatorPath,
    };
    expect(await runSetupCommand(deps)).toBe("done");
    const homePath = JSON.parse(await fs.readText(locatorPath)).homePath;
    const older = JSON.stringify({
      home_path: homePath,
      schema: "nido.home-locator.v1",
      version: 1,
    });
    await fs.writeText(locatorPath, older);

    printed.length = 0;
    expect(await runSetupCommand(deps)).toBe("done");
    expect(homeQuestions).toHaveLength(1);
    expect(printed[0]).toStartWith("Using your Nido Home:");
    expect(JSON.parse(await fs.readText(locatorPath))).toEqual({
      schema: "nido.home-locator.v2",
      homePath,
    });
    const backups = (await fs.readdir("/config/nido")).filter((name) => name.endsWith(".bak"));
    expect(backups).toHaveLength(1);
    expect(await fs.readText(`/config/nido/${backups[0]}`)).toBe(older);
  });

  it("treats an older Nido's locator that names no Home as not set up, keeping it as a backup", async () => {
    const locatorPath = "/config/nido/home.json";
    const fs = createFakeFs({
      files: { [locatorPath]: OLDER_NIDO_LOCATOR },
      directories: ["/", "/config", "/config/nido"],
    });
    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };
    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
      homeLocatorPath: locatorPath,
    };

    expect(await runSetupCommand(deps)).toBe("done");
    expect(printed.some((p) => p.includes("Old Home location file kept as:"))).toBe(true);
    const backups = (await fs.readdir("/config/nido")).filter((name) => name.endsWith(".bak"));
    expect(backups).toHaveLength(1);
    expect(await fs.readText(`/config/nido/${backups[0]}`)).toBe(OLDER_NIDO_LOCATOR);
  });

  describe("when the saved Home can't be found", () => {
    const locatorPath = "/config/nido/home.json";
    const missingMessage =
      "Unable to find your Home at `/gone/nido`. If it's on a drive, connect it and try again. If you moved it, run `nido home use <path>`.";
    const missingWithoutTerminal =
      "Unable to find your Home at `/gone/nido`. If it's on a drive, connect it and try again. If you moved it, run `nido home use <path>`. Creating a new Home can't be done without a terminal yet: run `nido setup` in a terminal and choose \"Create a new Home\".";
    const savedLocator = `${JSON.stringify({ schema: "nido.home-locator.v2", homePath: "/gone/nido" })}\n`;

    function setupWithMissingHome(answers: {
      choice?: "find" | "new" | null;
      movedPaths?: (string | null)[];
      confirmNew?: boolean;
      interactive?: boolean;
      options?: SetupOptions;
    }) {
      const fs = createFakeFs({
        files: { [locatorPath]: savedLocator, "/moved/nido/.nido/home.json": "{}" },
        directories: ["/", "/config", "/config/nido", "/moved", "/moved/nido", "/moved/nido/.nido"],
      });
      const asked: string[] = [];
      const confirmDefaults: (boolean | undefined)[] = [];
      const daemonHomes: string[] = [];
      const printed: string[] = [];
      const movedPaths = [...(answers.movedPaths ?? [])];
      const prompts: SetupPromptPort = {
        async text(message: string) {
          asked.push(message);
          return movedPaths.shift() ?? null;
        },
        async pathText(message: string) {
          asked.push(message);
          return "/test/home";
        },
        async nestText() {
          return "my-nest";
        },
        async select<T extends string>(
          message: string,
          options: readonly { value: T; label: string }[],
        ) {
          asked.push(message);
          if (message === "What would you like to do?") {
            expect(options.map((o) => o.label)).toEqual([
              "Find my Home (it moved)",
              "Create a new Home",
            ]);
            return answers.choice === null
              ? null
              : mockSelection(options, answers.choice ?? "find");
          }
          return mockSelection(options, "personal");
        },
        async presetSelect() {
          return "minimal";
        },
        async multiselect<T extends string>() {
          return [];
        },
        async confirm(message: string, initialValue?: boolean) {
          asked.push(message);
          if (message.startsWith("Create a new, empty Nido Home?")) {
            confirmDefaults.push(initialValue);
            return answers.confirmNew ?? false;
          }
          return true;
        },
      };
      const deps: SetupCommandDeps = {
        prompts,
        print: (line) => printed.push(line),
        fs,
        homeLocatorPath: locatorPath,
        installDaemon: async (homePath) => {
          daemonHomes.push(normalizeVirtualPath(homePath));
        },
        interactive: answers.interactive ?? true,
        ...(answers.options && { options: answers.options }),
      };
      return { fs, deps, asked, confirmDefaults, daemonHomes, printed };
    }

    it("stops with the message in a non-interactive run, without choosing", async () => {
      const run = setupWithMissingHome({ interactive: false });
      expect(await runSetupCommand(run.deps)).toBe("failed");
      expect(run.printed).toEqual([`⚠️ ${missingWithoutTerminal}`]);
      expect(run.asked).toEqual([]);
      expect(await run.fs.readText(locatorPath)).toBe(savedLocator);
    });

    it("finds a moved Home and points the locator and the daemon at it", async () => {
      const run = setupWithMissingHome({ choice: "find", movedPaths: ["/moved", "/moved/nido"] });
      expect(await runSetupCommand(run.deps)).toBe("done");
      expect(run.printed[0]).toBe(`⚠️ ${missingMessage}`);
      expect(
        run.printed.some((p) => p.includes("it isn't a Home (it has no `.nido/home.json`)")),
      ).toBe(true);
      expect(run.asked).toEqual([
        "What would you like to do?",
        "Where is your Nido Home now?",
        "Where is your Nido Home now?",
      ]);
      const saved = JSON.parse(await run.fs.readText(locatorPath));
      expect(normalizeVirtualPath(saved.homePath)).toBe("/moved/nido");
      expect(run.daemonHomes).toEqual(["/moved/nido"]);
      expect(await run.fs.stat("/gone/nido")).toBeNull();
    });

    it("creates a new Home only after a confirmation that defaults to No", async () => {
      const declined = setupWithMissingHome({ choice: "new", confirmNew: false });
      expect(await runSetupCommand(declined.deps)).toBe("stopped");
      expect(declined.confirmDefaults).toEqual([false]);
      expect(declined.asked).not.toContain("Where should your Nido Home directory live?");
      expect(await declined.fs.readText(locatorPath)).toBe(savedLocator);
      expect(await declined.fs.stat("/gone/nido")).toBeNull();

      const confirmed = setupWithMissingHome({ choice: "new", confirmNew: true });
      expect(await runSetupCommand(confirmed.deps)).toBe("done");
      expect(confirmed.asked).toContain("Where should your Nido Home directory live?");
      const saved = JSON.parse(await confirmed.fs.readText(locatorPath));
      expect(normalizeVirtualPath(saved.homePath)).toBe("/test/home/nido");
      expect(confirmed.daemonHomes).toEqual(["/test/home/nido"]);
      expect(await confirmed.fs.stat("/gone/nido")).toBeNull();
    });

    it("--home points the locator and the daemon at the moved Home without asking", async () => {
      const run = setupWithMissingHome({ interactive: false, options: { home: "/moved/nido" } });
      expect(await runSetupCommand(run.deps)).toBe("done");
      expect(run.asked).toEqual([]);
      const saved = JSON.parse(await run.fs.readText(locatorPath));
      expect(normalizeVirtualPath(saved.homePath)).toBe("/moved/nido");
      expect(run.daemonHomes).toEqual(["/moved/nido"]);
    });

    it("--home refuses a folder that isn't a Home and keeps the locator", async () => {
      const run = setupWithMissingHome({ interactive: false, options: { home: "/moved" } });
      expect(await runSetupCommand(run.deps)).toBe("failed");
      expect(run.printed.at(-1)).toContain("it isn't a Home (it has no `.nido/home.json`).");
      expect(await run.fs.readText(locatorPath)).toBe(savedLocator);
      expect(run.daemonHomes).toEqual([]);
    });

    it("--new-home --yes skips the choice and the confirmation", async () => {
      const run = setupWithMissingHome({ options: { newHome: true, yes: true } });
      expect(await runSetupCommand(run.deps)).toBe("done");
      expect(run.asked).not.toContain("What would you like to do?");
      expect(run.confirmDefaults).toEqual([]);
      const saved = JSON.parse(await run.fs.readText(locatorPath));
      expect(normalizeVirtualPath(saved.homePath)).toBe("/test/home/nido");
    });

    it("--new-home --yes without a terminal stops before asking anything", async () => {
      const run = setupWithMissingHome({
        interactive: false,
        options: { newHome: true, yes: true },
      });
      expect(await runSetupCommand(run.deps)).toBe("failed");
      expect(run.printed).toEqual([`⚠️ ${missingWithoutTerminal}`]);
      expect(run.asked).toEqual([]);
      expect(await run.fs.readText(locatorPath)).toBe(savedLocator);
      expect(run.daemonHomes).toEqual([]);
      expect(await run.fs.stat("/test/home")).toBeNull();
    });

    it("refuses flags that don't fit together, before reading anything", async () => {
      const cases: Array<[SetupOptions, string]> = [
        [{ newHome: true }, "Add `--yes` to confirm."],
        [{ yes: true }, "`--yes` only goes with `--new-home`."],
        [
          { home: "/moved/nido", newHome: true, yes: true },
          "Choose one: `--home <path>` or `--new-home --yes`.",
        ],
      ];
      for (const [options, message] of cases) {
        const run = setupWithMissingHome({ options });
        expect(await runSetupCommand(run.deps)).toBe("failed");
        expect(run.printed).toHaveLength(1);
        expect(run.printed[0]).toContain(message);
        expect(run.asked).toEqual([]);
        expect(await run.fs.readText(locatorPath)).toBe(savedLocator);
      }
    });
  });

  it("refuses --home and --new-home when there's no missing saved Home", async () => {
    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: {
        text: async () => null,
        pathText: async () => null,
        nestText: async () => null,
        select: async () => null,
        presetSelect: async () => null,
        multiselect: async () => null,
        confirm: async () => null,
      },
      print: (line) => printed.push(line),
      fs: createFakeFs(),
      homeLocatorPath: "/config/nido/home.json",
      options: { home: "/moved/nido" },
    };
    expect(await runSetupCommand(deps)).toBe("failed");
    expect(printed).toEqual([
      "`--home` and `--new-home` are only for when your saved Home can't be found.",
    ]);
  });

  it("warns in plain words when the locator can't be read, and leaves it alone", async () => {
    const locatorPath = "/config/nido/home.json";
    const fs = createFakeFs({
      files: { [locatorPath]: "{}" },
      directories: ["/", "/config", "/config/nido"],
    });
    fs.readText = async (path: string) => {
      if (normalizeVirtualPath(path) === locatorPath) {
        throw Object.assign(new Error("EACCES: permission denied, open"), { code: "EACCES" });
      }
      throw new Error(`ENOENT: ${path}`);
    };
    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: {
        async text() {
          return null;
        },
        async select<T extends string>() {
          return null;
        },
        async multiselect<T extends string>() {
          return null;
        },
        async confirm() {
          return null;
        },
      },
      print: (line) => printed.push(line),
      fs,
      homeLocatorPath: locatorPath,
    };

    expect(await runSetupCommand(deps)).toBe("stopped");
    expect(printed[0]).toContain(
      "⚠️ Unable to read your saved Nido Home location (`/config/nido/home.json`): permission denied. Setup won't change it.",
    );
  });

  it("file mismatch flow: prompts to view diff, prompts for resolution, and applies chosen resolution", async () => {
    const fs = createFakeFs({
      files: {
        "/test/home/nido/AGENTS.md": "custom user content",
      },
      directories: ["/", "/test", "/test/home", "/test/home/nido", "/test/home/nido/.nido"],
    });

    const confirmedPrompts: string[] = [];
    const selectPrompts: string[] = [];
    let capturedResolutionOptions: readonly { value: string; label: string }[] | undefined;

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(
        message: string,
        options: readonly { value: T; label: string; hint?: string }[],
      ) {
        selectPrompts.push(message);
        if (message.includes("How would you like to resolve")) {
          capturedResolutionOptions = options;
          return mockSelection(options, "keep-existing");
        }
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm(message: string) {
        confirmedPrompts.push(message);
        return true;
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("done");
    expect(confirmedPrompts.some((p) => p.startsWith("View diff for"))).toBe(true);
    expect(selectPrompts.some((p) => p.includes("How would you like to resolve"))).toBe(true);
    expect(capturedResolutionOptions?.map((o) => o.value)).toEqual([
      "keep-existing",
      "replace-with-nido",
      "rename-existing",
    ]);
    expect(capturedResolutionOptions?.find((o) => o.value === "replace-with-nido")?.label).toBe(
      "Replace with Nido version (Recommended)",
    );
    expect(capturedResolutionOptions?.find((o) => o.value === "rename-existing")?.label).toBe(
      "Rename existing to AGENTS.md.bak",
    );
    expect(confirmedPrompts).toContain("Proceed with setup?");

    // Since "keep-existing" was selected, custom content should be preserved
    const agentsContent = await fs.readText("/test/home/nido/AGENTS.md");
    expect(agentsContent).toBe("custom user content");
  });

  it("file mismatch flow: rename-existing backs up file to .bak and prints backup summary", async () => {
    const fs = createFakeFs({
      files: {
        "/test/home/nido/AGENTS.md": "my custom notes",
      },
      directories: ["/", "/test", "/test/home", "/test/home/nido", "/test/home/nido/.nido"],
    });

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(message: string, options: readonly { value: T }[]) {
        if (message.includes("resolve")) {
          return mockSelection(options, "rename-existing");
        }
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("done");

    // Assert backed up output is printed upon completion
    expect(printed.some((p) => p.includes("Backed up existing files"))).toBe(true);
    expect(printed.some((p) => p.includes("AGENTS.md → AGENTS.md.bak"))).toBe(true);

    // Assert file was renamed to .bak and new canonical Nido file was created
    const backupContent = await fs.readText("/test/home/nido/AGENTS.md.bak");
    expect(backupContent).toBe("my custom notes");
    const newContent = await fs.readText("/test/home/nido/AGENTS.md");
    expect(newContent).toContain("Nido Home");
  });

  it("file mismatch flow: rename-existing increments to .bak.1 if .bak exists and prints actual Core backup result", async () => {
    const fs = createFakeFs({
      files: {
        "/test/home/nido/AGENTS.md": "second custom notes",
        "/test/home/nido/AGENTS.md.bak": "original backup",
      },
      directories: ["/", "/test", "/test/home", "/test/home/nido", "/test/home/nido/.nido"],
    });

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(message: string, options: readonly { value: T }[]) {
        if (message.includes("resolve")) {
          return mockSelection(options, "rename-existing");
        }
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm() {
        return true;
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("done");

    // Crucial: Renders the actual Core backup result (.bak.1) rather than hardcoded .bak!
    expect(printed.some((p) => p.includes("Backed up existing files"))).toBe(true);
    expect(printed.some((p) => p.includes("AGENTS.md → AGENTS.md.bak.1"))).toBe(true);

    // Assert existing .bak was preserved and new backup was written to .bak.1
    expect(await fs.readText("/test/home/nido/AGENTS.md.bak")).toBe("original backup");
    expect(await fs.readText("/test/home/nido/AGENTS.md.bak.1")).toBe("second custom notes");
    expect(await fs.readText("/test/home/nido/AGENTS.md")).toContain("Nido Home");
  });

  it("general warning flow: aborts immediately if user does not acknowledge warning", async () => {
    // A partial nido target triggers a warning
    const fs = createFakeFs({
      directories: ["/", "/test", "/test/home", "/test/home/nido", "/test/home/nido/.nido"],
    });

    const confirmedPrompts: string[] = [];

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm(message: string) {
        confirmedPrompts.push(message);
        if (message.includes("Acknowledge this warning")) {
          return false; // User declines acknowledgement
        }
        return true; // User proceeds with setup
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("stopped");
    expect(printed.some((p) => p.includes("Setup aborted by user"))).toBe(true);
    // Crucial: "Proceed with setup?" is never asked when warning is declined
    expect(confirmedPrompts.includes("Proceed with setup?")).toBe(false);
    // Crucial: No nest directory was created on disk
    const nestStat = await fs.stat("/test/home/nido/nests/my-nest");
    expect(nestStat).toBeNull();
  });

  it("general warning flow: succeeds when user explicitly acknowledges warning", async () => {
    const fs = createFakeFs({
      directories: ["/", "/test", "/test/home", "/test/home/nido", "/test/home/nido/.nido"],
    });

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm(message: string) {
        if (message.includes("Acknowledge this warning")) {
          return true; // User explicitly acknowledges
        }
        return true;
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("done");
  });

  it("unresolvable conflict flow: stops immediately without asking warning acknowledgements or Proceed", async () => {
    // Has both a parent git repo (warning) AND foreign files in target dir (unresolvable conflict)
    const fs = createFakeFs({
      files: {
        "/test/home/nido/foreign.txt": "external data",
      },
      directories: ["/", "/test", "/test/.git", "/test/home", "/test/home/nido"],
    });

    const confirmedPrompts: string[] = [];

    const mockPrompts: SetupPromptPort = {
      async text() {
        return null;
      },
      async pathText() {
        return "/test/home";
      },
      async nestText() {
        return "my-nest";
      },
      async select<T extends string>(_message: string, options: readonly { value: T }[]) {
        return mockSelection(options, "personal");
      },
      async presetSelect() {
        return "minimal";
      },
      async multiselect<T extends string>() {
        return [];
      },
      async confirm(message: string) {
        confirmedPrompts.push(message);
        return true;
      },
    };

    const printed: string[] = [];
    const deps: SetupCommandDeps = {
      prompts: mockPrompts,
      print: (line) => printed.push(line),
      fs,
    };

    const outcome = await runSetupCommand(deps);
    expect(outcome).toBe("failed");
    expect(
      printed.some((p) => p.includes("Unable to continue setup because of unresolved conflicts")),
    ).toBe(true);
    // Crucial: Neither warning acknowledgement nor "Proceed with setup?" was asked!
    expect(confirmedPrompts.length).toBe(0);
  });
});
