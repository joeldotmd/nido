import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createCli, type CliDeps } from "./cli.js";
import { testDeps } from "./testing/cli-deps.js";
import type { SetupOutcome } from "./commands/setup.js";
import { configureCliColor, isCliColorEnabled } from "./ui/style.js";
import { NUMBER_OPTIONS } from "./typed-argv.js";
import { camelCase } from "./usage-error.js";

let previousNoColor: string | undefined;
let previousForceColor: string | undefined;

beforeEach(() => {
  previousNoColor = process.env.NO_COLOR;
  previousForceColor = process.env.FORCE_COLOR;
  process.env.NO_COLOR = "1";
  delete process.env.FORCE_COLOR;
  configureCliColor("never");
});

afterEach(() => {
  if (previousNoColor === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = previousNoColor;

  if (previousForceColor === undefined) delete process.env.FORCE_COLOR;
  else process.env.FORCE_COLOR = previousForceColor;

  configureCliColor("never");
});

describe("@nido/cli", () => {
  it("groups top-level help by user intent", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "-h", "--color", "never"], { run: false });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain("Nido — Human & AI Shared Workspace (0.0.0-test)");
    expect(help).toContain("Usage:\n  nido <command> [...flags] [...args]");
    expect(help).toContain("Commands:");
    expect(help.indexOf("setup")).toBeLessThan(help.indexOf("list [path]"));
    expect(help.indexOf("list [path]")).toBeLessThan(help.indexOf("create <kind> [...args]"));
    expect(help).toContain("read <path>");
    expect(help).toContain("daemon, monitor              Start Nido's background monitor");
    expect(help).toContain(
      "web                          Run the API and the Web app here, until Ctrl+C",
    );
    expect(help).toContain("copy <source> <target>");
    expect(help).toContain("move <source> <target>");
    expect(help).toContain("recover [id]");
    expect(help).toContain("trash <action> [path]        Manage the current Nest's trash");
    expect(help).toContain("links --broken");
    expect(help).toContain("<command> --help");
    expect(help).toContain("--color <when>");
    expect(help).not.toContain("\u001b[");
  });

  it("renders valid ANSI help only when color is forced", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "-h", "--color", "always"], { run: false });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain("\u001b[36m");
    // Both names in the row are commands, so both are cyan.
    expect(help).toContain("\u001b[36mdaemon\u001b[39m, \u001b[36mmonitor\u001b[39m");
    const withoutAnsi = help.replace(/\u001b\[[0-9;]*m/g, "");
    expect(withoutAnsi).not.toMatch(/\[[0-9;]+m/);
    expect(withoutAnsi).toContain("Usage:\n  nido <command> [...flags] [...args]");
  });

  it("rejects invalid color modes before command execution", () => {
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    cli.parse(["bun", "nido", "tree", "--color", "sometimes"], { run: false });
    expect(errors).toEqual(['Invalid --color value "sometimes". Use auto, always, or never.']);
    expect(exitCodes).toEqual([1]);
  });

  it("lists the setup flags for a missing saved Home", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "setup", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain("--home <path>");
    expect(help).toContain("--new-home");
    expect(help).toContain("Confirm --new-home");
    expect(help).toContain("needs --yes and a terminal");
  });

  it("passes the setup flags to setup", async () => {
    const seen: unknown[] = [];
    const cli = createCli({
      ...testDeps(),
      setup: (options) => {
        seen.push(options);
        return "done";
      },
    });
    cli.parse(["bun", "nido", "setup", "--home", "/moved/nido"], { run: false });
    await cli.runMatchedCommand();
    cli.parse(["bun", "nido", "setup", "--new-home", "--yes"], { run: false });
    await cli.runMatchedCommand();
    expect(seen).toEqual([{ home: "/moved/nido" }, { newHome: true, yes: true }]);
  });

  it("renders consistent per-command usage, arguments, flags, and examples", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "tree", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain("Show a bounded content hierarchy.");
    expect(help).toContain("Usage:\n  nido tree [path] [...flags]");
    expect(help).toContain("Arguments:\n  [path]  Content path (default: current directory)");
    expect(help).toContain("Flags:");
    expect(help).not.toContain("Output:");
    expect(help).not.toContain("--icons");
    expect(help).not.toContain("--color");
    expect(help).toContain("Examples:\n  nido tree");
  });

  it("indents every usage line by two spaces", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "read", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    expect(output.join("\n")).toContain(
      "Usage:\n  nido read <path> [...flags]\n  nido read --id <id> [...flags]\n",
    );
  });

  it("shows the daemon's help for nido monitor", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "monitor", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain("Start Nido's background monitor (the daemon).");
    expect(help).toContain("<action>  Background monitor action");
    expect(help).toContain(
      "Usage:\n  nido daemon\n  nido daemon <install|status|stop|restart|uninstall>\n  nido monitor\n  nido monitor <install|status|stop|restart|uninstall>",
    );
  });

  it("shows nido web's help", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "web", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain(
      "Run the API and the Web app here, until Ctrl+C (in a checkout: a dev build, with this copy's background monitor).",
    );
    expect(help).toContain(
      "Usage:\n  nido web [--port <n>]\n  nido web <install|status|stop|restart|uninstall>",
    );
    expect(help).toContain(
      "--port <n>      Run `nido web` on this port or fail if it's taken. For `nido web pair`, use the running Web app's port.",
    );
    expect(help).toContain("Examples:\n  nido web\n  nido web --port 6441\n  nido web install");
  });

  it("runs each Web app service action, and refuses others and --port with one", async () => {
    const actions: unknown[] = [];
    const errors: string[] = [];
    let exitCode = 0;
    const cli = createCli(
      testDeps({
        webService: (action) => void actions.push(action),
        web: () => {
          throw new Error("not a service action");
        },
        printError: (line) => void errors.push(line),
        setExitCode: (code) => {
          exitCode = code;
        },
      }),
    );
    for (const argv of [
      ["install"],
      ["status"],
      ["stop"],
      ["restart"],
      ["uninstall"],
      ["start"],
      ["stop", "--port", "6441"],
    ]) {
      cli.parse(["bun", "nido", "web", ...argv], { run: false });
      await cli.runMatchedCommand();
      cli.unsetMatchedCommand();
    }
    expect(actions).toEqual(["install", "status", "stop", "restart", "uninstall"]);
    expect(errors).toEqual([
      "Unable to run `nido web start`: this action does not exist. Use `install`, `status`, `stop`, `restart`, `uninstall` or `pair`.",
      "Unable to use `--port` with `nido web stop`: the Web app service always uses port 6436.",
    ]);
    expect(exitCode).toBe(1);
  });

  it("runs nido web with the port as typed", async () => {
    const calls: unknown[] = [];
    const cli = createCli(testDeps({ web: (options) => void calls.push(options) }));
    cli.parse(["bun", "nido", "web"], { run: false });
    await cli.runMatchedCommand();
    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "web", "--port", "06441"], { run: false });
    await cli.runMatchedCommand();
    expect(calls).toEqual([{}, { port: "06441" }]);
  });

  it("runs nido web pair with the port as typed", async () => {
    const calls: unknown[] = [];
    const cli = createCli(testDeps({ webPair: (options) => void calls.push(options) }));
    for (const argv of [["pair"], ["pair", "--port", "06441"]]) {
      cli.parse(["bun", "nido", "web", ...argv], { run: false });
      await cli.runMatchedCommand();
      cli.unsetMatchedCommand();
    }
    expect(calls).toEqual([{}, { port: "06441" }]);
  });

  it("keeps shared presentation controls out of simple command help", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "inspect", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain(
      "Flags:\n  -n, --nest <name>  Work in this Nest; paths start at its top",
    );
    expect(help).toContain("\n  -h, --help");
    expect(help).not.toContain("Output:");
    expect(help).not.toContain("--icons");
    expect(help).not.toContain("--color");
    expect(help).not.toContain("(default: auto)");
  });

  it("documents shared presentation controls only in top-level help", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "-h", "--color", "never"], { run: false });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain(
      "Output:\n  --icons <mode>  Icon mode: auto, unicode, ascii, none\n  --color <when>  Color: auto, always, never",
    );
  });

  it("shows create aliases inline with their canonical types", () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      createCli(testDeps()).parse(["bun", "nido", "create", "-h", "--color", "never"], {
        run: false,
      });
    } finally {
      console.info = originalInfo;
    }

    const help = output.join("\n");
    expect(help).toContain("folder, directory <path>  Create a folder");
    expect(help).toContain(
      "markdown <path>           Create standalone Markdown (.md added when omitted)",
    );
    expect(help).not.toContain("container");
  });

  it("routes top-level inspect, list, tree, and read commands", async () => {
    const inspected: string[] = [];
    const listed: string[] = [];
    const treed: string[] = [];
    const read: string[] = [];
    const cli = createCli(
      testDeps({
        contentInspect: (path) => {
          inspected.push(path);
        },
        contentList: (path) => {
          listed.push(path);
        },
        contentTree: (path) => {
          treed.push(path);
        },
        contentRead: (path) => {
          read.push(path);
        },
      }),
    );

    cli.parse(["bun", "nido", "inspect", "packages"], { run: false });
    await cli.runMatchedCommand();
    expect(cli.matchedCommandName).toBe("inspect");
    expect(inspected).toEqual(["packages"]);

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "list", "packages"], { run: false });
    await cli.runMatchedCommand();
    expect(listed).toEqual(["packages"]);

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "tree", "."], { run: false });
    await cli.runMatchedCommand();
    expect(treed).toEqual(["."]);

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "read", "README.md"], { run: false });
    await cli.runMatchedCommand();
    expect(read).toEqual(["README.md"]);
  });

  it("routes read --raw as a read presentation option", async () => {
    const calls: Array<{ path: string; raw: boolean }> = [];
    const cli = createCli(
      testDeps({
        contentRead: (path, _iconMode, options) => {
          calls.push({ path, raw: options.raw ?? false });
        },
      }),
    );

    cli.parse(["bun", "nido", "read", "README.md", "--raw"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual([{ path: "README.md", raw: true }]);
  });

  it("routes settings actions and rejects unknown ones", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        settings: (action, args) => {
          calls.push(`settings:${action}:${args.join(",")}`);
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    cli.parse(["bun", "nido", "settings", "set", "appearance.theme", "nido-dark"], {
      run: false,
    });
    await cli.runMatchedCommand();
    expect(cli.matchedCommandName).toBe("settings");

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "settings", "list"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "settings", "reset"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual(["settings:set:appearance.theme,nido-dark", "settings:list:"]);
    expect(errors).toEqual([
      "Unable to run `nido settings reset`: this action does not exist. Use `list`, `get`, `set`, `unset`, `validate`, `path` or `schema`.",
    ]);
    expect(exitCodes).toEqual([1]);
  });

  it("rejects an unknown background monitor action", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        daemon: (action) => {
          calls.push(action ?? "alone");
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    for (const name of ["monitor", "daemon"]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", name, "frobnicate"], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual([]);
    expect(errors).toEqual([
      "Unable to run `nido monitor frobnicate`: this action does not exist. Use `install`, `status`, `stop`, `restart` or `uninstall`.",
      "Unable to run `nido daemon frobnicate`: this action does not exist. Use `install`, `status`, `stop`, `restart` or `uninstall`.",
    ]);
    expect(exitCodes).toEqual([1, 1]);
  });

  it("routes home use and rejects other actions or a missing path", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        useHome: (path) => {
          calls.push(`home:use:${path}`);
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    for (const args of [["use", "~/nido"], ["use", "2026"], ["switch", "~/nido"], ["use"]]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", "home", ...args], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual(["home:use:~/nido", "home:use:2026"]);
    expect(errors).toEqual([
      "Unable to run `nido home switch`: this action does not exist. Use `use`.",
      "Usage: `nido home use <path>`",
    ]);
    expect(exitCodes).toEqual([1, 1]);
  });

  it("rejects a catalog action other than refresh", async () => {
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        refreshCatalog: () => {
          throw new Error("must not refresh");
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    cli.parse(["bun", "nido", "catalog", "rebuild"], { run: false });
    await cli.runMatchedCommand();

    expect(errors).toEqual([
      "Unable to run `nido catalog rebuild`: this action does not exist. Use `refresh`.",
    ]);
    expect(exitCodes).toEqual([1]);
  });

  it("exits with failure only when setup couldn't continue", async () => {
    const cases: Array<[SetupOutcome, number[]]> = [
      ["done", []],
      ["stopped", []],
      ["failed", [1]],
    ];
    for (const [outcome, expected] of cases) {
      const exitCodes: number[] = [];
      const cli = createCli(
        testDeps({ setup: () => outcome, setExitCode: (code) => exitCodes.push(code) }),
      );
      cli.parse(["bun", "nido", "setup"], { run: false });
      await cli.runMatchedCommand();
      expect(exitCodes).toEqual(expected);
    }
  });

  it("finishes human command output centrally but skips setup", async () => {
    const finished: string[] = [];
    let cli: ReturnType<typeof createCli>;
    cli = createCli(
      testDeps({
        finishHumanOutput: () => finished.push(cli.matchedCommandName ?? "unknown"),
      }),
    );

    cli.parse(["bun", "nido", "inspect", "."], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "read", "README.md", "--raw"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "setup"], { run: false });
    await cli.runMatchedCommand();

    expect(finished).toEqual(["inspect", "read"]);
  });
  it("defaults read-only commands to the current directory", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        contentInspect: (path) => {
          calls.push(`inspect:${path}`);
        },
        contentList: (path) => {
          calls.push(`list:${path}`);
        },
        contentTree: (path) => {
          calls.push(`tree:${path}`);
        },
      }),
    );

    for (const command of ["inspect", "list", "tree"]) {
      cli.parse(["bun", "nido", command], { run: false });
      await cli.runMatchedCommand();
      cli.unsetMatchedCommand();
    }

    expect(calls).toEqual(["inspect:.", "list:.", "tree:."]);
  });

  it("routes tree-only controls and rejects invalid limits", async () => {
    const calls: Array<{ path: string; options: Record<string, unknown>; flags: unknown }> = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        contentTree: (path, _iconMode, options, flags) => {
          calls.push({ path, options, flags });
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    cli.parse(
      [
        "bun",
        "nido",
        "tree",
        ".",
        "--no-hide-git-ignored",
        "--hide",
        "*.log",
        "--internal",
        "--depth",
        "4",
        "--max-entries",
        "250",
      ],
      { run: false },
    );
    await cli.runMatchedCommand();
    expect(calls).toEqual([
      {
        path: ".",
        options: {
          maxDepth: 4,
          maxEntries: 250,
          includeInternal: true,
          all: false,
        },
        flags: { hideGitIgnored: false, hide: ["*.log"] },
      },
    ]);

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "tree", ".", "--depth", "nope"], { run: false });
    await cli.runMatchedCommand();
    expect(calls).toHaveLength(1);
    expect(errors).toContain("--depth must be an integer >= 0.");
    expect(exitCodes).toContain(1);

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "tree", ".", "--show-ignored"], { run: false });
    await cli.runMatchedCommand();
    expect(calls).toHaveLength(1);
    expect(errors).toContain(
      "Unable to run `nido tree`: it has no --show-ignored option. Run `nido tree --help` to see how to use it.",
    );
  });

  it("explains a mistyped command in one line and exits 1, without a stack trace", async () => {
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const nests: string[] = [];
    const cli = createCli(
      testDeps({
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
        enterNest: async (name) => {
          nests.push(name);
          return false;
        },
      }),
    );
    for (const args of [
      ["list", "-z"],
      ["create", "page", "notes", "--in"],
      ["find", "notes", "extra"],
      ["list", "--no-bogus"],
      ["list", "--showIgnored"],
      ["list", "-z", "--nest", "nowhere"],
      ["list", "-n"],
      ["find", "notes", "a", "b"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...args], { run: false });
      await cli.runMatchedCommand();
    }
    expect(errors).toEqual([
      "Unable to run `nido list`: it has no -z option. Run `nido list --help` to see how to use it.",
      "Unable to run `nido create page`: --in needs a value. Run `nido create page --help` to see how to use it.",
      'Enter one name. Put patterns in quotes: `nido find "*.md"`.',
      "Unable to run `nido list`: it has no --no-bogus option. Run `nido list --help` to see how to use it.",
      "Unable to run `nido list`: it has no --showIgnored option. Run `nido list --help` to see how to use it.",
      "Unable to run `nido list`: it has no -z option. Run `nido list --help` to see how to use it.",
      "Unable to run `nido list`: -n needs a value. Run `nido list --help` to see how to use it.",
      'Enter one name. Put patterns in quotes: `nido find "*.md"`.',
    ]);
    expect(exitCodes).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(nests).toEqual([]);
  });

  it("passes list only the hidden-file flags given, so the rest use the settings", async () => {
    const calls: Array<{ iconMode: string; flags: unknown }> = [];
    const cli = createCli(
      testDeps({
        contentList: (_path, iconMode, flags) => {
          calls.push({ iconMode, flags });
        },
      }),
    );

    for (const args of [
      [],
      ["--no-hide-dotfiles", "--hide-git-ignored", "--hide", "*.log", "--hide", "tmp"],
      ["--hide-dotfiles", "--show-hidden"],
    ]) {
      cli.parse(["bun", "nido", "list", ".", ...args], { run: false });
      await cli.runMatchedCommand();
      cli.unsetMatchedCommand();
    }

    expect(calls).toEqual([
      { iconMode: "auto", flags: {} },
      {
        iconMode: "auto",
        flags: { hideDotfiles: false, hideGitIgnored: true, hide: ["*.log", "tmp"] },
      },
      { iconMode: "auto", flags: { hideDotfiles: true, showHidden: true } },
    ]);
  });

  it("passes list, find and tree the types --type names, and refuses an unknown one", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        contentList: (_path, _iconMode, flags) => {
          calls.push(`list:${JSON.stringify(flags)}`);
        },
        find: (_name, _iconMode, flags) => {
          calls.push(`find:${JSON.stringify(flags)}`);
        },
        contentTree: (_path, _iconMode, _options, flags) => {
          calls.push(`tree:${JSON.stringify(flags)}`);
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    for (const argv of [
      ["list", "-t", "page", "-t", "directory"],
      ["find", "notes", "--type", "project", "--show-hidden"],
      ["tree", "--type=markdown"],
      ["find", "notes", "-t", "page", "-t", "pages"],
      ["list", "--type", "nope"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual([
      'list:{"types":["page","folder"]}',
      'find:{"showHidden":true,"types":["project"]}',
      'tree:{"types":["markdown"]}',
    ]);
    expect(errors).toEqual([
      "Unable to run `nido find`: `--type` does not accept `pages`. Use `page`, `project`, `folder` (or `directory`), `file`, `markdown` or `reference`.",
      "Unable to run `nido list`: `--type` does not accept `nope`. Use `page`, `project`, `folder` (or `directory`), `file`, `markdown` or `reference`.",
    ]);
    expect(exitCodes).toEqual([1, 1]);
  });

  it("passes projects its icon mode and hidden-file flags", async () => {
    const calls: Array<{ iconMode: string; flags: unknown }> = [];
    const cli = createCli(
      testDeps({
        projects: (iconMode, flags) => {
          calls.push({ iconMode, flags });
        },
      }),
    );

    for (const args of [[], ["--show-hidden", "--hide", "old/**", "--icons", "ascii"]]) {
      cli.parse(["bun", "nido", "projects", ...args], { run: false });
      await cli.runMatchedCommand();
      cli.unsetMatchedCommand();
    }

    expect(calls).toEqual([
      { iconMode: "auto", flags: {} },
      { iconMode: "ascii", flags: { hide: ["old/**"], showHidden: true } },
    ]);
  });

  it("routes create page directly or through --in child creation", async () => {
    const created: string[] = [];
    const children: Array<[string, string]> = [];
    const cli = createCli(
      testDeps({
        createPage: (path) => {
          created.push(path);
        },
        createChildPage: (parentPath, childName) => {
          children.push([parentPath, childName]);
        },
      }),
    );

    cli.parse(["bun", "nido", "create", "page", "notes"], { run: false });
    await cli.runMatchedCommand();
    expect(cli.matchedCommandName).toBe("create page");
    expect(created).toEqual(["notes"]);

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "create", "page", "child", "--in", "notes"], {
      run: false,
    });
    await cli.runMatchedCommand();
    expect(children).toEqual([["notes", "child"]]);
  });

  it("routes create project with default/explicit templates and --in placement", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        createProject: (path, subtype) => {
          calls.push(`project:${path}:${subtype}`);
        },
        createChildProject: (parent, name, subtype) => {
          calls.push(`project:${parent}/${name}:${subtype}`);
        },
      }),
    );

    cli.parse(["bun", "nido", "create", "project", "one"], { run: false });
    await cli.runMatchedCommand();
    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "create", "project", "two", "--template", "software"], {
      run: false,
    });
    await cli.runMatchedCommand();
    cli.unsetMatchedCommand();
    cli.parse(
      ["bun", "nido", "create", "project", "three", "--template", "research", "--in", "projects"],
      { run: false },
    );
    await cli.runMatchedCommand();

    expect(calls).toEqual([
      "project:one:general",
      "project:two:software",
      "project:projects/three:research",
    ]);
  });

  it("routes filesystem create types and aliases to canonical operations", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        createContainer: (path) => {
          calls.push(`folder:${path}`);
        },
        createMarkdown: (path) => {
          calls.push(`markdown:${path}`);
        },
        createFile: (path) => {
          calls.push(`file:${path}`);
        },
      }),
    );

    for (const args of [
      ["create", "folder", "one"],
      ["create", "directory", "two"],
      ["create", "markdown", "three"],
      ["create", "file", "four.json"],
    ]) {
      cli.parse(["bun", "nido", ...args], { run: false });
      await cli.runMatchedCommand();
      cli.unsetMatchedCommand();
    }

    expect(calls).toEqual(["folder:one", "folder:two", "markdown:three", "file:four.json"]);
  });

  it("routes convert and assess with user-facing vocabulary", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        convert: (path, type) => {
          calls.push(`convert:${path}->${type}`);
        },
        assess: (path) => {
          calls.push(`assess:${path}`);
        },
      }),
    );

    cli.parse(["bun", "nido", "convert", "existing", "page"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "assess", "notes.md"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "assess"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "convert", "existing", "project"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual([
      "convert:existing->page",
      "assess:notes.md",
      "assess:.",
      "convert:existing->project",
    ]);
  });

  it("routes copy and move with explicit transfer controls", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        copy: (source, target, _icons, options) => {
          calls.push(`copy:${source}->${target}:${options.yes}:${options.dryRun}`);
        },
        move: (source, target, _icons, options) => {
          calls.push(`move:${source}->${target}:${options.dryRun}`);
        },
      }),
    );

    cli.parse(["bun", "nido", "copy", "a.txt", "inbox/a.txt", "--dry-run"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "move", "b.txt", "archive/b.txt"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual([
      "copy:a.txt->inbox/a.txt:false:true",
      "move:b.txt->archive/b.txt:false",
    ]);
  });

  it("has no --yes for a move, which never asks, and keeps it for a copy", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const cli = createCli(
      testDeps({
        printError: (message) => errors.push(message),
        setExitCode: () => {},
        copy: (source, _target, _icons, options) => {
          calls.push(`copy:${source}:${options.yes}`);
        },
        move: (source) => {
          calls.push(`move:${source}`);
        },
      }),
    );
    for (const args of [
      ["move", "a", "b", "--yes"],
      ["move", "a", "b", "-y"],
      ["copy", "a", "b", "--yes"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...args], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual(["copy:a:true"]);
    expect(errors).toEqual([
      "Unable to run `nido move`: it has no --yes option. Run `nido move --help` to see how to use it.",
      "Unable to run `nido move`: it has no -y option. Run `nido move --help` to see how to use it.",
    ]);
  });

  it("routes a move's and a copy's link flags, with --leave-links-in repeatable", async () => {
    const seen: unknown[] = [];
    const record =
      (operation: string) =>
      (...[, , , options]: Parameters<CliDeps["move"]>) => {
        seen.push({
          operation,
          leaveLinks: options.leaveLinks,
          leaveLinksIn: options.leaveLinksIn,
        });
      };
    const cli = createCli(testDeps({ move: record("move"), copy: record("copy") }));
    for (const operation of ["move", "copy"]) {
      for (const argv of [
        [operation, "a", "b"],
        [operation, "a", "b", "--leave-links"],
        [operation, "a", "b", "--leave-links-in", "sealed.md", "--leave-links-in", "2026"],
      ]) {
        cli.unsetMatchedCommand();
        cli.parse(["bun", "nido", ...argv], { run: false });
        await cli.runMatchedCommand();
      }
    }
    expect(seen).toEqual(
      ["move", "copy"].flatMap((operation) => [
        { operation, leaveLinks: false, leaveLinksIn: [] },
        { operation, leaveLinks: true, leaveLinksIn: [] },
        { operation, leaveLinks: false, leaveLinksIn: ["sealed.md", "2026"] },
      ]),
    );
  });

  it("routes --keep-both and --replace for move and copy, refusing both at once", async () => {
    const seen: string[] = [];
    const errors: string[] = [];
    const codes: number[] = [];
    const cli = createCli(
      testDeps({
        move: (_source, _target, _icons, options) => void seen.push(`move:${options.ifTaken}`),
        copy: (_source, _target, _icons, options) => void seen.push(`copy:${options.ifTaken}`),
        printError: (message) => void errors.push(message),
        setExitCode: (code) => void codes.push(code),
      }),
    );
    for (const argv of [
      ["move", "a", "b"],
      ["move", "a", "b", "--keep-both"],
      ["copy", "a", "b", "--replace"],
      ["copy", "a", "b", "--keep-both", "--replace"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }
    expect(seen).toEqual(["move:undefined", "move:keep-both", "copy:replace"]);
    expect(errors).toEqual([
      "Unable to run `nido copy`: choose either `--keep-both` or `--replace`.",
    ]);
    expect(codes).toEqual([1]);
  });

  it("routes recover with and without a transfer ID", async () => {
    const calls: (string | undefined)[] = [];
    const cli = createCli(testDeps({ recover: (id) => void calls.push(id) }));

    cli.parse(["bun", "nido", "recover"], { run: false });
    await cli.runMatchedCommand();
    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "recover", "transfer-1"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual([undefined, "transfer-1"]);
  });

  it("routes undo with a change ID", async () => {
    const calls: string[] = [];
    const cli = createCli(testDeps({ undo: (id) => void calls.push(id) }));

    cli.parse(["bun", "nido", "undo", "019a4b2e-0000-7000-8000-0000000000a1"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual(["019a4b2e-0000-7000-8000-0000000000a1"]);
  });

  it("routes versions on, off and status, and refuses a flag of another action", async () => {
    const calls: unknown[] = [];
    const errors: string[] = [];
    let exitCode = 0;
    const cli = createCli(
      testDeps({
        versions: (action, options) => void calls.push([action, options]),
        enterNest: async () => true,
        printError: (message: string) => void errors.push(message),
        setExitCode: (code: number) => void (exitCode = code),
      }),
    );
    const run = async (...argv: string[]) => {
      cli.parse(["bun", "nido", ...argv, "--color", "never"], { run: false });
      await cli.runMatchedCommand();
    };
    await run("versions", "on", "--yes", "-n", "work");
    await run("versions", "off");
    await run("versions", "status", "--excluded");
    expect(calls).toEqual([
      ["on", { yes: true, excluded: false, nest: "work" }],
      ["off", { yes: false, excluded: false, nest: null }],
      ["status", { yes: false, excluded: true, nest: null }],
    ]);
    expect(exitCode).toBe(0);

    await run("versions", "off", "--yes");
    await run("versions", "on", "--excluded");
    await run("versions", "start");
    expect(errors).toEqual([
      "Unable to run `nido versions off`: `--yes` is only for `nido versions on`.",
      "Unable to run `nido versions on`: `--excluded` is only for `nido versions status`.",
      "Unable to run `nido versions start`: this action does not exist. Use `list`, `show`, `diff`, `on`, `off` or `status`.",
    ]);
    expect(calls).toHaveLength(3);
    expect(exitCode).toBe(1);
  });

  it("routes versions list, show and diff, with IDs and paths as typed", async () => {
    const calls: unknown[] = [];
    const errors: string[] = [];
    const cli = createCli(
      testDeps({
        lookBack: (request, nest) => void calls.push([request, nest]),
        enterNest: async () => true,
        printError: (message: string) => void errors.push(message),
      }),
    );
    const run = async (...argv: string[]) => {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", "versions", ...argv, "--color", "never"], { run: false });
      await cli.runMatchedCommand();
    };
    await run("list");
    await run("list", "--deleted", "notes", "--limit", "5", "-n", "work");
    await run("show", "12345678");
    await run("show", "1234e567", "007");
    await run("diff", "a1b2c3d4", "a.md");
    await run("diff", "a1b2c3d4", "--against", "00001234");
    const path = undefined;
    expect(calls).toEqual([
      [{ action: "list", path, deleted: false, limit: 100 }, null],
      [{ action: "list", path: "notes", deleted: true, limit: 5 }, "work"],
      [{ action: "show", version: "12345678", path }, null],
      [{ action: "show", version: "1234e567", path: "007" }, null],
      [{ action: "diff", version: "a1b2c3d4", path: "a.md", against: "current" }, null],
      [{ action: "diff", version: "a1b2c3d4", path, against: "00001234" }, null],
    ]);

    await run("show");
    await run("list", "a.md", "b.md");
    await run("status", "a.md");
    await run("show", "a1b2c3d4", "--against", "previous");
    await run("list", "--limit", "0");
    expect(errors).toEqual([
      "Usage: `nido versions show <version> [path]`",
      "Usage: `nido versions list [path]`",
      "Usage: `nido versions status`",
      "Unable to run `nido versions show`: `--against` is only for `nido versions diff`.",
      "--limit must be an integer >= 1.",
    ]);
    expect(calls).toHaveLength(6);
  });

  it("routes trash add, list, restore and empty, and refuses any other action", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const codes: number[] = [];
    const cli = createCli(
      testDeps({
        trashAdd: (path, iconMode) => void calls.push(`add:${path}:${iconMode}`),
        trashList: (iconMode, show) => void calls.push(`list:${iconMode}:${show}`),
        trashRestore: (path, ifTaken) => void calls.push(`restore:${path}:${ifTaken}`),
        trashEmpty: (show) => void calls.push(`empty:${show}`),
        printError: (message) => void errors.push(message),
        setExitCode: (code) => void codes.push(code),
      }),
    );
    const run = async (...argv: string[]) => {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    };

    await run("trash", "add", "inbox/boarding-pass.pdf");
    await run("trash", "list", "--icons", "ascii");
    await run("trash", "restore", "inbox/boarding-pass.pdf");
    await run("trash", "restore", "inbox/draft-letter", "--keep-both");
    await run("trash", "restore", "inbox/draft-letter", "--replace");
    await run("trash", "empty");
    await run("trash", "list", "-t", "page");
    await run("trash", "list", "--type", "project");
    await run("trash", "list", "-t", "project", "-t", "page");
    await run("trash", "empty", "-t", "project");
    expect(calls).toEqual([
      "add:inbox/boarding-pass.pdf:auto",
      "list:ascii:all",
      "restore:inbox/boarding-pass.pdf:undefined",
      "restore:inbox/draft-letter:keep-both",
      "restore:inbox/draft-letter:replace",
      "empty:all",
      "list:auto:pages",
      "list:auto:projects",
      "list:auto:pages",
      "empty:projects",
    ]);
    expect(errors).toEqual([]);

    await run("trash", "purge");
    await run("trash", "add");
    await run("trash", "restore");
    await run("trash", "restore", "inbox/draft-letter", "--keep-both", "--replace");
    await run("trash", "add", "inbox/draft-letter", "--replace");
    await run("trash", "list", "--keep-both");
    await run("trash", "empty", "inbox");
    await run("trash", "empty", "--replace");
    await run("trash", "list", "-t", "file");
    await run("trash", "add", "inbox/draft-letter", "-t", "page");
    expect(errors).toEqual([
      "Unable to run `nido trash purge`: this action does not exist. Use `add`, `list`, `restore` or `empty`.",
      "Usage: `nido trash add <path>`",
      "Usage: `nido trash restore <path> [--keep-both | --replace]`",
      "Unable to run `nido trash restore`: choose either `--keep-both` or `--replace`.",
      "Unable to run `nido trash add`: `--replace` is only for `nido trash restore`.",
      "Unable to run `nido trash list`: `--keep-both` is only for `nido trash restore`.",
      "Usage: `nido trash empty`",
      "Unable to run `nido trash empty`: `--replace` is only for `nido trash restore`.",
      "Unable to run `nido trash list`: `--type` does not accept `file`. Use `page` or `project`.",
      "Unable to run `nido trash add`: `--type` is only for `nido trash list` and `nido trash empty`.",
    ]);
    expect(codes).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(calls).toHaveLength(10);
  });

  it("lists delete and trash empty in the help", async () => {
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      for (const argv of [["--help"], ["delete", "--help"], ["trash", "--help"]]) {
        const cli = createCli(testDeps());
        cli.parse(["bun", "nido", ...argv], { run: false });
        await cli.runMatchedCommand();
      }
    } finally {
      console.info = originalInfo;
    }
    const help = output.join("\n");
    expect(help).toMatch(/delete <path> +Delete an item permanently\n/);
    expect(help).toContain("nido delete --trashed <path> [...flags]");
    expect(help).toMatch(/--trashed +Delete an item from the trash/);
    expect(help).toContain("nido trash empty [...flags]");
    expect(help).toMatch(/<action> +add, list, restore, or empty\n/);
    expect(help).toMatch(/empty +Delete all items in the trash permanently\n/);
  });

  it("routes delete and delete --trashed, and prints the usage without a path", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const codes: number[] = [];
    const cli = createCli(
      testDeps({
        delete: (path, options) => void calls.push(`${path}:${options.trashed}`),
        printError: (message) => void errors.push(message),
        setExitCode: (code) => void codes.push(code),
      }),
    );
    const run = async (...argv: string[]) => {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    };

    await run("delete", "inbox/boarding-pass.pdf");
    await run("delete", "--trashed", "inbox/draft-letter");
    expect(calls).toEqual(["inbox/boarding-pass.pdf:false", "inbox/draft-letter:true"]);

    await run("delete");
    await run("delete", "--trashed");
    expect(errors).toEqual([
      "Usage: `nido delete <path>`",
      "Usage: `nido delete --trashed <path>`",
    ]);
    expect(codes).toEqual([1, 1]);
    expect(calls).toHaveLength(2);
  });

  it("lists broken links with --broken, and prints the links help without it", async () => {
    let runs = 0;
    const output: string[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
    try {
      const cli = createCli(testDeps({ linksBroken: () => void runs++ }));
      cli.parse(["bun", "nido", "links"], { run: false });
      await cli.runMatchedCommand();
      expect(runs).toBe(0);
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", "links", "--broken"], { run: false });
      await cli.runMatchedCommand();
      expect(runs).toBe(1);
    } finally {
      console.info = originalInfo;
    }
    const help = output.join("\n");
    expect(help).toContain("Check the links in the current Nest's Markdown.");
    expect(help).toContain("nido links --broken [--nest <name>]");
    expect(help).toContain("--broken           List all broken links");
  });

  it("runs a Nest command from the Nest --nest or -n names, and not at all when it's missing", async () => {
    const calls: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        enterNest: async (name) => {
          calls.push(`enter:${name}`);
          return name !== "garden";
        },
        contentList: (path) => {
          calls.push(`list:${path}`);
        },
        identify: (path) => {
          calls.push(`identify:${path}`);
        },
        refreshCatalog: (options) => {
          calls.push(`catalog:${JSON.stringify(options)}`);
        },
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    for (const argv of [
      ["list", "notes", "--nest", "work"],
      ["identify", "a.md", "-n", "2026"],
      ["list", "--nest", "garden"],
      ["catalog", "refresh", "-n", "work"],
      ["list"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual([
      "enter:work",
      "list:notes",
      "enter:2026",
      "identify:a.md",
      "enter:garden",
      'catalog:{"nest":"work"}',
      "list:.",
    ]);
    expect(exitCodes).toEqual([1]);
  });

  it("routes nest adopt with its flags, and nest unregister with the Nest's name", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        enterNest: async (name) => {
          calls.push(`enter:${name}`);
          return true;
        },
        adopt: (folder, options) => {
          calls.push(`adopt:${folder ?? "."}:${JSON.stringify(options)}`);
        },
        unregister: (name, options) => {
          calls.push(`unregister:${name}:${JSON.stringify(options)}`);
        },
        printError: (message) => void errors.push(message),
        setExitCode: (code) => void exitCodes.push(code),
      }),
    );

    for (const argv of [
      ["nest", "adopt"],
      [
        "nest",
        "adopt",
        "nests/sample",
        "--name",
        "sample.md",
        "--purpose",
        "personal-work",
        "--slug",
        "sample",
      ],
      ["nest", "adopt", "--dry-run"],
      ["nest", "unregister", "sample", "--dry-run"],
      ["nest", "unregister", "Sample"],
      ["nest", "unregister"],
      ["nest", "unregister", "sample", "--slug", "other"],
      ["nest", "unregister", "--nest", "sample"],
      ["nest", "adpot"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual([
      "adopt:.:{}",
      'adopt:nests/sample:{"name":"sample.md","purpose":"personal-work","slug":"sample"}',
      'adopt:.:{"dryRun":true}',
      'unregister:sample:{"dryRun":true}',
      "unregister:Sample:{}",
    ]);
    expect(errors).toEqual([
      "Unable to run `nido nest unregister`: it needs <name>. Run `nido nest unregister --help` to see how to use it.",
      "Unable to run `nido nest unregister`: --slug is for `nido nest adopt`. Run `nido nest unregister --help` to see how to use it.",
      "Unable to run `nido nest`: it has no --nest option. Run `nido nest --help` to see how to use it.",
      "Unable to run `nido nest adpot`: this action does not exist. Use `adopt` or `unregister`.",
    ]);
    expect(exitCodes).toEqual([1, 1, 1, 1]);
  });

  it("offers --nest only on commands that work on a Nest", () => {
    const cli = createCli(testDeps());
    const withNest = cli.commands
      .filter((command) => command.hasOption("nest"))
      .map((command) => command.name);
    expect(withNest).toEqual([
      "inspect",
      "read",
      "catalog",
      "history",
      "identify",
      "fields",
      "set",
      "unset",
      "items",
      "list",
      "projects",
      "pages",
      "find",
      "tree",
      "create page",
      "create project",
      "create folder",
      "create markdown",
      "create file",
      "create field",
      "create view",
      "convert",
      "assess",
      "copy",
      "move",
      "recover",
      "rename",
      "undo",
      "trash",
      "versions",
      "delete",
      "links",
    ]);
  });

  it("routes catalog, history, identity, and daemon commands", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        refreshCatalog: (options) => {
          calls.push(`catalog:refresh:${JSON.stringify(options)}`);
        },
        history: (path, limit, iconMode) => {
          calls.push(`history:${path ?? "."}:${limit}:${iconMode}`);
        },
        identify: (path) => {
          calls.push(`identify:${path}`);
        },
        daemon: (action) => {
          calls.push(`daemon:${action}`);
        },
      }),
    );

    cli.parse(["bun", "nido", "catalog", "refresh"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "catalog", "refresh", "--all"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "catalog", "refresh", "-n", "work"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "catalog", "refresh", "--nest", "2026"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "history", "notes.txt", "--limit", "10"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "identify", "asset.bin"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "daemon", "status"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "daemon", "restart"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "monitor", "status"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "monitor", "restart"], { run: false });
    await cli.runMatchedCommand();

    expect(calls).toEqual([
      "catalog:refresh:{}",
      'catalog:refresh:{"all":true}',
      'catalog:refresh:{"nest":"work"}',
      'catalog:refresh:{"nest":"2026"}',
      "history:notes.txt:10:auto",
      "identify:asset.bin",
      "daemon:status",
      "daemon:restart",
      "daemon:status",
      "daemon:restart",
    ]);
  });

  it("routes items, with a view and a Nest", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        enterNest: async (name) => {
          calls.push(`enter:${name}`);
          return true;
        },
        items: (path, options) => {
          calls.push(`items:${path}:${JSON.stringify(options)}`);
        },
      }),
    );
    for (const argv of [
      ["items", "tasks"],
      ["items", "tasks", "--view", "Board"],
      ["items", "tasks", "--view", "This week", "-n", "work"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual([
      "items:tasks:{}",
      'items:tasks:{"view":"Board"}',
      "enter:work",
      'items:tasks:{"view":"This week"}',
    ]);
  });

  it("routes fields, set and unset, with each value a multi choice field takes", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        enterNest: async (name) => {
          calls.push(`enter:${name}`);
          return true;
        },
        fields: (path) => {
          calls.push(`fields:${path}`);
        },
        set: (path, name, values) => {
          calls.push(`set:${path}:${name}:${JSON.stringify(values)}`);
        },
        unset: (path, name) => {
          calls.push(`unset:${path}:${name}`);
        },
      }),
    );
    for (const argv of [
      ["fields", "tasks/fix-login.md"],
      ["fields", "a.md", "-n", "work"],
      ["set", "a.md", "status", "Done"],
      ["set", "a.md", "tags", "login", "web"],
      ["set", "a.md", "points", "--", "-3"],
      ["unset", "a.md", "due", "--nest", "work"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual([
      "fields:tasks/fix-login.md",
      "enter:work",
      "fields:a.md",
      'set:a.md:status:["Done"]',
      'set:a.md:tags:["login","web"]',
      'set:a.md:points:["-3"]',
      "enter:work",
      "unset:a.md:due",
    ]);
  });

  it("uses framework-required operands for create and convert commands", async () => {
    const errors: string[] = [];
    const cli = createCli(testDeps({ printError: (message) => errors.push(message) }));
    const cases = [
      [["create", "page"], "create page", "<name>"],
      [["create", "project"], "create project", "<name>"],
      [["create", "folder"], "create folder", "<path>"],
      [["create", "markdown"], "create markdown", "<path>"],
      [["create", "file"], "create file", "<path>"],
      [["create", "field"], "create field", "<path>, <name>, and <type>"],
      [["create", "view"], "create view", "<path>, <name>, and <layout>"],
      [["rename"], "rename", "<page> and <title>"],
      [["convert"], "convert", "<target> and <type>"],
      [["copy"], "copy", "<source> and <target>"],
      [["move"], "move", "<source> and <target>"],
    ] as const;

    for (const [args, command, needs] of cases) {
      cli.parse(["bun", "nido", ...args], { run: false });
      await cli.runMatchedCommand();
      expect(errors.pop()).toBe(
        `Unable to run \`nido ${command}\`: it needs ${needs}. Run \`nido ${command} --help\` to see how to use it.`,
      );
      cli.unsetMatchedCommand();
    }
  });

  it("accepts a name, --text, or both and rejects invalid find arguments", async () => {
    const calls: unknown[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        find: (name) => {
          calls.push([name]);
        },
        findText: (name, text) => {
          calls.push([name, text]);
        },
        printError: (line) => errors.push(line),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );
    for (const args of [
      ["cart"],
      ["--text", "2026"],
      ["*.ts", "--text", "total(", "--match-case"],
      ["--regex", "--text=tot.l"],
      ["--text", ""],
      [],
      ["cart", "--regex"],
      ["cart", "--match-case"],
      ["--text", "beans", "--text", "peas"],
      ["--text", "plant", "the", "beans"],
      ["cart", "--text=plant", "beans", "--regex"],
      ["--text", "costs", "$5", "today"],
      ["cart", "extra", "--text", "beans"],
      ["--text"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", "find", ...args], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual([
      ["cart"],
      [undefined, { text: "2026", regex: false, matchCase: false }],
      ["*.ts", { text: "total(", regex: false, matchCase: true }],
      [undefined, { text: "tot.l", regex: true, matchCase: false }],
      [undefined, { text: "", regex: false, matchCase: false }],
    ]);
    expect(errors).toEqual([
      "Enter a name, or use `--text <text>`.",
      "Unable to use `--regex` without `--text`.",
      "Unable to use `--match-case` without `--text`.",
      "Unable to run `nido find`: use `--text` only once.",
      'Put the words in quotes: `nido find --text "plant the beans"`.',
      'Put the words in quotes: `nido find --text "plant beans"`.',
      'Put the words in quotes: `nido find --text "plant the beans"`.',
      'Enter one name. Put patterns in quotes: `nido find "*.md"`.',
      "Unable to run `nido find`: --text needs a value. Run `nido find --help` to see how to use it.",
    ]);
    expect(exitCodes).toEqual(errors.map(() => 1));
  });

  it("reads by path or by --id, and asks for exactly one of them", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        contentRead: (path, _iconMode, options) => {
          calls.push(`path:${path}:${options.raw}`);
        },
        contentReadById: (id, _iconMode, options) => {
          calls.push(`id:${id}:${options.raw}`);
        },
        printError: (line) => errors.push(line),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    for (const argv of [
      ["read", "notes.md"],
      ["read", "--id", "abc", "--raw"],
      ["read", "--id", "2026"],
      ["read"],
      ["read", "notes.md", "--id", "abc"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual(["path:notes.md:false", "id:abc:true", "id:2026:false"]);
    expect(errors).toEqual([
      "Usage: `nido read <path>` or `nido read --id <id>`",
      "Usage: `nido read <path>` or `nido read --id <id>`",
    ]);
    expect(exitCodes).toEqual([1, 1]);
  });

  // An all-digit ID, leading zeros, an exponent and a digit string past a safe integer.
  const numberLike = ["01900000000070008000000000009999", "007", "1e5", "98765432109876543210"];

  it("keeps number-like names, paths, patterns and IDs as typed", async () => {
    for (const value of numberLike) {
      const calls: string[] = [];
      const cli = createCli(
        testDeps({
          setup: (options) => {
            calls.push(`setup:${options.home}`);
            return "done";
          },
          enterNest: async (name) => {
            calls.push(`nest:${name}`);
            return true;
          },
          contentList: (_path, _iconMode, flags) => {
            if (flags.hide) calls.push(`hide:${flags.hide.join(",")}`);
          },
          contentReadById: (id) => {
            calls.push(`id:${id}`);
          },
          createChildPage: (parent) => {
            calls.push(`page in:${parent}`);
          },
          createChildProject: (parent) => {
            calls.push(`project in:${parent}`);
          },
          refreshCatalog: (options) => {
            calls.push(`catalog nest:${options.nest}`);
          },
          printError: (message) => calls.push(message),
        }),
      );

      for (const argv of [
        ["setup", "--home", value],
        ["read", "--id", value],
        [`--id=${value}`, "read"],
        ["list", "--nest", value],
        ["list", "-n", value],
        ["list", `-n=${value}`],
        ["list", "-n", value, "--nest", "other"],
        ["list", "--nest", value, "--no-nest"],
        ["list", "--hide", value],
        ["list", "--hide", value, "--hide", "tmp"],
        ["create", "page", "child", "--in", value],
        ["create", "project", "child", "--in", value],
        ["create", "project", "child", "--template", value],
        ["catalog", "refresh", "-n", value],
        ["find", "notes", "-t", value],
      ]) {
        cli.unsetMatchedCommand();
        cli.parse(["bun", "nido", ...argv], { run: false });
        await cli.runMatchedCommand();
      }

      expect(calls).toEqual([
        `setup:${value}`,
        `id:${value}`,
        `id:${value}`,
        `nest:${value}`,
        `nest:${value}`,
        `nest:${value}`,
        `nest:${value}`,
        `Unable to run \`nido list\`: --nest needs a value. Run \`nido list --help\` to see how to use it.`,
        `hide:${value}`,
        `hide:${value},tmp`,
        `page in:${value}`,
        `project in:${value}`,
        `Invalid --template value "${value}". Use general, software, research, or lightweight.`,
        `catalog nest:${value}`,
        `Unable to run \`nido find\`: \`--type\` does not accept \`${value}\`. Use \`page\`, \`project\`, \`folder\` (or \`directory\`), \`file\`, \`markdown\` or \`reference\`.`,
      ]);
    }
  });

  it("accepts --lines with a path or --id and rejects invalid ranges", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        contentRead: (path, _iconMode, { lines }) => {
          calls.push(`path:${path}:${lines?.startLine}-${lines?.endLine}`);
        },
        contentReadById: (id, _iconMode, { lines }) => {
          calls.push(`id:${id}:${lines?.startLine}-${lines?.endLine}`);
        },
        enterNest: async (name) => {
          calls.push(`nest:${name}`);
          return true;
        },
        printError: (message) => calls.push(message),
      }),
    );
    for (const argv of [
      ["read", "cart.ts", "--lines", "10"],
      ["read", "--id", "abc", "--lines=10-20"],
      ["read", "garden", "--nest", "work", "--lines", "8"],
      ["read", "cart.ts", "--lines", "ten"],
      ["read", "cart.ts"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual([
      "path:cart.ts:10-10",
      "id:abc:10-20",
      "nest:work",
      "path:garden:8-8",
      "Unable to use `--lines ten`: enter a line number or range, such as 10 or 10-20.",
      "path:cart.ts:undefined-undefined",
    ]);
  });

  it("keeps number-like arguments as typed", async () => {
    for (const value of numberLike) {
      const calls: string[] = [];
      const cli = createCli(
        testDeps({
          find: (name) => {
            calls.push(`find:${name}`);
          },
          contentRead: (path) => {
            calls.push(`read:${path}`);
          },
          contentList: (path) => {
            calls.push(`list:${path}`);
          },
          createPage: (path) => {
            calls.push(`page:${path}`);
          },
          settings: (action, args) => {
            calls.push(`settings:${action}:${args.join(",")}`);
          },
        }),
      );

      for (const argv of [
        ["find", value],
        ["read", value],
        ["read", "--raw", value],
        ["list", value],
        ["create", "page", value],
        ["settings", "set", "files.hide", value],
      ]) {
        cli.unsetMatchedCommand();
        cli.parse(["bun", "nido", ...argv], { run: false });
        await cli.runMatchedCommand();
      }

      expect(calls).toEqual([
        `find:${value}`,
        `read:${value}`,
        `read:${value}`,
        `list:${value}`,
        `page:${value}`,
        `settings:set:files.hide,${value}`,
      ]);
    }
  });

  it("still reads --limit, --depth and --max-entries as numbers", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        history: (_path, limit) => {
          calls.push(`limit:${limit}`);
        },
        contentTree: (_path, _iconMode, options) => {
          calls.push(`tree:${options.maxDepth}:${options.maxEntries}`);
        },
      }),
    );

    for (const argv of [
      ["history", "--limit", "007"],
      ["history", "--limit", "1e2"],
      ["tree", "--depth", "007", "--max-entries", "1e3"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual(["limit:7", "limit:100", "tree:7:1000"]);
  });

  // Every flag that takes no value, with a command that uses it. `run` is the arguments typed after
  // `nido`, around the one word that must stay an argument; `seen` is what the command receives.
  const flagRows: {
    flag: string;
    run: (flag: string, word: string) => string[];
    seen: (word: string) => string;
  }[] = [
    ...(
      [
        ["--show-hidden", '{"showHidden":true}'],
        ["--hide-dotfiles", '{"hideDotfiles":true}'],
        ["--no-hide-dotfiles", '{"hideDotfiles":false}'],
        ["--hide-git-ignored", '{"hideGitIgnored":true}'],
        ["--no-hide-git-ignored", '{"hideGitIgnored":false}'],
      ] as const
    ).flatMap(([flag, flags]) => [
      {
        flag,
        run: (typed: string, word: string) => ["list", typed, word],
        seen: (word: string) => `list:${word}:${flags}`,
      },
      {
        flag,
        run: (typed: string, word: string) => ["find", typed, word],
        seen: (word: string) => `find:${word}:${flags}`,
      },
      {
        flag,
        run: (typed: string, word: string) => ["tree", typed, word],
        seen: (word: string) => `tree:${word}:${flags}:false:false`,
      },
    ]),
    {
      flag: "--pages-only",
      run: (flag, word) => ["list", flag, word],
      seen: (word) => `list:${word}:{"pagesOnly":true}`,
    },
    {
      flag: "--internal",
      run: (flag, word) => ["tree", flag, word],
      seen: (word) => `tree:${word}:{}:true:false`,
    },
    {
      flag: "--all",
      run: (flag, word) => ["tree", flag, word],
      seen: (word) => `tree:${word}:{}:false:true`,
    },
    {
      flag: "--raw",
      run: (flag, word) => ["read", flag, word],
      seen: (word) => `read:${word}:true`,
    },
    {
      flag: "--yes",
      run: (flag, word) => ["copy", flag, word, "target"],
      seen: (word) => `copy:${word}:true:false`,
    },
    {
      flag: "-y",
      run: (flag, word) => ["copy", flag, word, "target"],
      seen: (word) => `copy:${word}:true:false`,
    },
    {
      flag: "--leave-links",
      run: (flag, word) => ["move", flag, word, "target"],
      seen: (word) => `move:${word}:false:true`,
    },
    {
      flag: "--dry-run",
      run: (flag, word) => ["copy", flag, word, "target"],
      seen: (word) => `copy:${word}:false:true`,
    },
    {
      flag: "--all",
      run: (flag) => ["catalog", flag, "refresh"],
      seen: () => "catalog:refresh",
    },
    {
      // `links` takes no argument, so the word is refused rather than taken as the flag's value.
      flag: "--broken",
      run: (flag, word) => ["links", flag, word],
      seen: () => "",
    },
    {
      flag: "--keep-both",
      run: (flag, word) => ["trash", "restore", flag, word],
      seen: (word) => `restore:${word}:keep-both`,
    },
    {
      flag: "--replace",
      run: (flag, word) => ["trash", "restore", flag, word],
      seen: (word) => `restore:${word}:replace`,
    },
    {
      // The word after it is the action, so other words are refused.
      flag: "--excluded",
      run: (flag) => ["versions", flag, "status"],
      seen: () => "versions:status:true",
    },
    {
      flag: "--deleted",
      run: (flag, word) => ["versions", "list", flag, word],
      seen: (word) => `look-back:${word}:true`,
    },
    {
      flag: "--trashed",
      run: (flag, word) => ["delete", flag, word],
      seen: (word) => `delete:${word}:true`,
    },
    {
      flag: "--descending",
      run: (flag, word) => ["create", "view", flag, word, "Soon", "list"],
      seen: (word) => `view:${word}:true`,
    },
    {
      flag: "--yes",
      run: (flag, word) => ["rename", "field", flag, word, "status", "stage"],
      seen: (word) => `rename:field:${word}:true`,
    },
    {
      flag: "--yes",
      run: (flag, word) => ["delete", "field", flag, word, "status"],
      seen: (word) => `delete-setting:field:${word}:true`,
    },
    {
      flag: "--regex",
      run: (flag, word) => ["find", "--text", "beans", flag, word],
      seen: (word) => `find-text:${word}:beans:true:false`,
    },
    {
      flag: "--match-case",
      run: (flag, word) => ["find", "--text", "beans", flag, word],
      seen: (word) => `find-text:${word}:beans:false:true`,
    },
  ];

  const flagCli = (calls: string[]) =>
    createCli(
      testDeps({
        contentList: (path, _icons, flags) => {
          calls.push(`list:${path}:${JSON.stringify(flags)}`);
        },
        find: (name, _icons, flags) => {
          calls.push(`find:${name}:${JSON.stringify(flags)}`);
        },
        findText: (name, { text, regex, matchCase }) => {
          calls.push(`find-text:${name}:${text}:${regex}:${matchCase}`);
        },
        contentTree: (path, _icons, options, flags) => {
          calls.push(
            `tree:${path}:${JSON.stringify(flags)}:${options.includeInternal}:${options.all}`,
          );
        },
        contentRead: (path, _icons, options) => {
          calls.push(`read:${path}:${options.raw}`);
        },
        copy: (source, _target, _icons, options) => {
          calls.push(`copy:${source}:${options.yes}:${options.dryRun}`);
        },
        move: (source, _target, _icons, options) => {
          calls.push(`move:${source}:${options.dryRun}:${options.leaveLinks}`);
        },
        refreshCatalog: (options) => {
          calls.push(`catalog:${options.all ? "refresh" : "none"}`);
        },
        linksBroken: () => {
          calls.push("links:broken");
        },
        trashRestore: (path, ifTaken) => {
          calls.push(`restore:${path}:${ifTaken}`);
        },
        versions: (action, options) => {
          calls.push(`versions:${action}:${options.excluded}`);
        },
        lookBack: (request) => {
          if (request.action === "list") calls.push(`look-back:${request.path}:${request.deleted}`);
        },
        delete: (path, options) => {
          calls.push(`delete:${path}:${options.trashed}`);
        },
        createView: (path, _name, _layout, options) => {
          calls.push(`view:${path}:${options.descending}`);
        },
        renameSetting: (kind, path, _name, _to, options) => {
          calls.push(`rename:${kind}:${path}:${options.yes}`);
        },
        deleteSetting: (kind, path, _name, options) => {
          calls.push(`delete-setting:${kind}:${path}:${options.yes}`);
        },
      }),
    );

  it("renames a page, or a field or a view, by what's typed", async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    const run = async (...words: string[]) => {
      const cli = createCli(
        testDeps({
          rename: (path, title) => void calls.push(`page:${path}:${title}`),
          renameSetting: (kind, path, name, to, { yes }) =>
            void calls.push(`${kind}:${path}:${name}:${to}:${yes}`),
          printError: (line) => errors.push(line),
        }),
      );
      cli.parse(["bun", "nido", "rename", ...words], { run: false });
      await cli.runMatchedCommand();
    };
    await run("untitled", "Trip plan");
    // A page can be named `field` too.
    await run("field", "Trip plan");
    await run("field", "tasks", "status", "stage", "--yes");
    await run("view", "tasks", "Board", "By status");
    expect(calls).toEqual([
      "page:untitled:Trip plan",
      "page:field:Trip plan",
      "field:tasks:status:stage:true",
      "view:tasks:Board:By status:false",
    ]);
    await run("untitled", "Trip", "plan");
    await run("field", "tasks", "status");
    expect(calls).toHaveLength(4);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("Usage: `nido rename <page> <title>`");
  });

  it("never lets a flag that takes no value take the next word", async () => {
    const wrong: string[] = [];
    for (const row of flagRows) {
      for (const word of ["notes", ...numberLike]) {
        const calls: string[] = [];
        const cli = flagCli(calls);
        const argv = row.run(row.flag, word);
        cli.parse(["bun", "nido", ...argv], { run: false });
        await cli.runMatchedCommand();
        if (calls.join("|") !== row.seen(word)) {
          wrong.push(`nido ${argv.join(" ")}: expected ${row.seen(word)}, got ${calls.join("|")}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("covers every flag the CLI declares without a value", () => {
    const covered = new Set(flagRows.map((row) => camelCase(row.flag.replace(/^-+(no-)?/, ""))));
    const cli = createCli(testDeps());
    const declared = new Set(
      cli.commands.flatMap((command) =>
        command.options.filter((option) => option.isBoolean).map((option) => option.name),
      ),
    );
    // `setup` takes no argument for a row to put after `--new-home`; its own test routes it.
    declared.delete("newHome");
    expect([...declared].filter((name) => !covered.has(name))).toEqual([]);
  });

  it("lists only options the CLI declares as numbers, and reads each as one", async () => {
    const cli = createCli(testDeps());
    const declared = new Set(cli.commands.flatMap((c) => c.options.map((o) => o.name)));
    // A stale entry shows up here. Removing a listed option fails below, since the handlers refuse
    // anything but a number, so `--limit 5` fails unless `limit` is listed.
    expect([...NUMBER_OPTIONS].filter((name) => !declared.has(name))).toEqual([]);
    const seen: string[] = [];
    const run = createCli(
      testDeps({
        history: (_path, limit) => {
          seen.push(`limit:${limit}`);
        },
        contentTree: (_path, _icons, options) => {
          seen.push(`tree:${options.maxDepth}:${options.maxEntries}`);
        },
        printError: (message) => seen.push(message),
      }),
    );
    for (const argv of [
      ["history", "--limit", "2"],
      ["tree", "--depth", "1", "--max-entries", "5"],
      ["history", "--limit", "abc"],
    ]) {
      run.unsetMatchedCommand();
      run.parse(["bun", "nido", ...argv], { run: false });
      await run.runMatchedCommand();
    }
    expect(seen).toEqual(["limit:2", "tree:1:5", "--limit must be an integer >= 1."]);
  });

  it("reads --flag true, --flag false and --flag=false as the flag's value", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        contentList: (path, _icons, flags) => {
          calls.push(`${path}:${JSON.stringify(flags)}`);
        },
      }),
    );
    for (const argv of [
      ["list", "--show-hidden", "true"],
      ["list", "--show-hidden", "false"],
      ["list", "--show-hidden=false"],
      ["list", "--show-hidden=true", "007"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual([
      '.:{"showHidden":true}',
      '.:{"showHidden":false}',
      '.:{"showHidden":false}',
      '007:{"showHidden":true}',
    ]);
  });

  it("reads every word after `--` as an argument, as typed", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        contentRead: (path, _icons, options) => {
          calls.push(`read:${path}:${options.raw}`);
        },
        contentList: (path, _icons, flags) => {
          calls.push(`list:${path}:${JSON.stringify(flags)}`);
        },
        find: (name) => {
          calls.push(`find:${name}`);
        },
        createFile: (path) => {
          calls.push(`file:${path}`);
        },
        printError: (message) => calls.push(message),
      }),
    );
    for (const argv of [
      ["read", "--", "-leading-name"],
      ["read", "--", "--raw"],
      ["list", "--", "projects"],
      ["list", "--show-hidden", "--", "true"],
      ["find", "--", "--draft"],
      ["create", "file", "--", "-dash.txt"],
      ["read", "notes.md", "--", "extra"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }
    expect(calls).toEqual([
      "read:-leading-name:false",
      "read:--raw:false",
      "list:projects:{}",
      'list:true:{"showHidden":true}',
      "find:--draft",
      "file:-dash.txt",
      'Unable to run `nido read`: it doesn\'t take "extra". Run `nido read --help` to see how to use it.',
    ]);
  });

  it("reads `--color` after `--` as an argument, without changing the color", async () => {
    const calls: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        contentRead: (path) => {
          calls.push(`read:${path}`);
        },
        printError: (message) => calls.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );
    for (const argv of [
      ["read", "--", "--color=always"],
      ["read", "--", "--color=bogus"],
      ["read", "--", "--color"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
      // NO_COLOR is set, so `auto` leaves color off; `--color=always` would turn it on.
      expect(isCliColorEnabled()).toBe(false);
    }
    expect(calls).toEqual(["read:--color=always", "read:--color=bogus", "read:--color"]);
    expect(exitCodes).toEqual([]);
  });

  it("routes pages and find with their hidden-file flags", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        pages: (iconMode, flags) => {
          calls.push(`pages:${iconMode}:${JSON.stringify(flags)}`);
        },
        find: (name, iconMode, flags) => {
          calls.push(`find:${name}:${iconMode}:${JSON.stringify(flags)}`);
        },
      }),
    );

    for (const argv of [
      ["pages", "--show-hidden"],
      ["find", "2026", "--icons", "ascii", "--no-hide-dotfiles"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual([
      'pages:auto:{"showHidden":true}',
      'find:2026:ascii:{"hideDotfiles":false}',
    ]);
  });

  it("passes --pages-only to pages and list", async () => {
    const calls: string[] = [];
    const cli = createCli(
      testDeps({
        pages: (_iconMode, flags) => {
          calls.push(`pages:${JSON.stringify(flags)}`);
        },
        contentList: (path, _iconMode, flags) => {
          calls.push(`list:${path}:${JSON.stringify(flags)}`);
        },
      }),
    );

    for (const argv of [
      ["pages", "--pages-only"],
      ["pages"],
      ["list", "projects", "--pages-only", "-t", "folder"],
      ["list"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...argv], { run: false });
      await cli.runMatchedCommand();
    }

    expect(calls).toEqual([
      'pages:{"pagesOnly":true}',
      "pages:{}",
      'list:projects:{"types":["folder"],"pagesOnly":true}',
      "list:.:{}",
    ]);
  });

  it("describes --pages-only the same way in pages and list help", () => {
    for (const command of ["pages", "list"]) {
      const output: string[] = [];
      const originalInfo = console.info;
      console.info = (...args: unknown[]) => output.push(args.map(String).join(" "));
      try {
        createCli(testDeps()).parse(["bun", "nido", command, "-h", "--color", "never"], {
          run: false,
        });
      } finally {
        console.info = originalInfo;
      }
      expect(output.join("\n")).toMatch(/\n {2}--pages-only +Show only Nido pages *\n/);
    }
  });

  it("passes explicit icon modes and rejects invalid values before routing", async () => {
    const modes: string[] = [];
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        contentList: (_path, iconMode) => {
          modes.push(`list:${iconMode}`);
        },
        createFile: (_path, iconMode) => {
          modes.push(`file:${iconMode}`);
        },
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    cli.parse(["bun", "nido", "list", ".", "--icons", "ascii"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "create", "file", "x.txt", "--icons=none"], { run: false });
    await cli.runMatchedCommand();

    cli.unsetMatchedCommand();
    cli.parse(["bun", "nido", "inspect", ".", "--icons", "emoji"], { run: false });
    await cli.runMatchedCommand();

    expect(modes).toEqual(["list:ascii", "file:none"]);
    expect(errors).toEqual(['Invalid --icons value "emoji". Use auto, unicode, ascii, or none.']);
    expect(exitCodes).toEqual([1]);
  });

  it("reports unsupported create types instead of pretending semantic types exist", async () => {
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    const originalInfo = console.info;
    console.info = () => {};
    try {
      for (const args of [
        ["create", "area", "demo"],
        ["create", "container", "notes", "--template", "software"],
        ["create", "-n", "work", "page", "notes"],
        ["create", "--bogus"],
        ["create:page", "notes"],
      ]) {
        cli.unsetMatchedCommand();
        cli.parse(["bun", "nido", ...args], { run: false });
        await cli.runMatchedCommand();
      }
    } finally {
      console.info = originalInfo;
    }

    const kinds =
      "choose page, project, field, view, folder, markdown, or file. Run `nido create --help` to see how to use it.";
    expect(errors).toEqual([
      `Unable to run \`nido create area\`: ${kinds}`,
      `Unable to run \`nido create container\`: ${kinds}`,
      "Unable to run `nido create`: put options after `page`. Run `nido create page --help` to see how to use it.",
      `Unable to run \`nido create\`: ${kinds}`,
      "Unable to run `nido create:page`: there's no such command. Did you mean `nido create page`? Run `nido --help` to see all commands.",
    ]);
    expect(exitCodes).toEqual([1, 1, 1, 1, 1]);
  });

  it("says which kind of create takes an option given to another kind", async () => {
    const errors: string[] = [];
    const cli = createCli(testDeps({ printError: (message) => errors.push(message) }));
    for (const args of [
      ["create", "folder", "notes", "--template", "software"],
      ["create", "markdown", "notes", "--in", "pages"],
      ["create", "file", "notes", "--bogus"],
    ]) {
      cli.unsetMatchedCommand();
      cli.parse(["bun", "nido", ...args], { run: false });
      await cli.runMatchedCommand();
    }

    expect(errors).toEqual([
      "Unable to run `nido create folder`: --template is for `nido create project`. Run `nido create folder --help` to see how to use it.",
      "Unable to run `nido create markdown`: --in is for `nido create page` or `nido create project`. Run `nido create markdown --help` to see how to use it.",
      "Unable to run `nido create file`: it has no --bogus option. Run `nido create file --help` to see how to use it.",
    ]);
  });

  it("prints the help for `nido help`, as for `nido --help`", () => {
    const errors: string[] = [];
    const cli = createCli(testDeps({ printError: (message) => errors.push(message) }));
    const originalInfo = console.info;
    const info: unknown[] = [];
    console.info = (...args: unknown[]) => info.push(...args);
    try {
      cli.parse(["bun", "nido", "help"], { run: false });
    } finally {
      console.info = originalInfo;
    }
    expect(errors).toEqual([]);
    expect(info.join("\n")).toContain("catalog refresh");

    info.length = 0;
    console.info = (...args: unknown[]) => info.push(...args);
    try {
      cli.parse(["bun", "nido", "help", "create"], { run: false });
    } finally {
      console.info = originalInfo;
    }
    expect(errors).toEqual([]);
    expect(info.join("\n")).toContain("nido create");
  });

  it("prints the same help for `nido help create <kind>` as for `nido create <kind> --help`", () => {
    const helpFor = (argv: string[]) => {
      const info: unknown[] = [];
      const originalInfo = console.info;
      console.info = (...args: unknown[]) => info.push(...args);
      try {
        createCli(testDeps()).parse(["bun", "nido", ...argv], { run: false });
      } finally {
        console.info = originalInfo;
      }
      return info.join("\n");
    };
    for (const kind of ["page", "directory"]) {
      const help = helpFor(["help", "create", kind]);
      expect(help).not.toContain("Create a Nido object or filesystem entry");
      expect(help).toBe(helpFor(["create", kind, "--help"]));
    }
  });

  it("treats the removed content namespace as an unknown top-level command", () => {
    const errors: string[] = [];
    const exitCodes: number[] = [];
    const cli = createCli(
      testDeps({
        printError: (message) => errors.push(message),
        setExitCode: (code) => exitCodes.push(code),
      }),
    );

    const originalInfo = console.info;
    const info: unknown[] = [];
    console.info = (...args: unknown[]) => info.push(...args);
    try {
      cli.parse(["bun", "nido", "content", "list"], { run: false });
    } finally {
      console.info = originalInfo;
    }

    // One line, without the whole help after it.
    expect(info).toEqual([]);
    expect(errors).toEqual([
      "Unable to run `nido content`: there's no such command. Did you mean `nido list`? Run `nido --help` to see all commands.",
    ]);
    expect(exitCodes).toEqual([1]);
  });
});
