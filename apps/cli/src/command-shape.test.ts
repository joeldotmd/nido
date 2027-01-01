import { describe, expect, it } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { createCli, type CliDeps } from "./cli.js";
import {
  ACTION_WORDS,
  AREAS,
  OLD_NAMES,
  SERVICES,
  wrongActionMessage,
  type AreaOrService,
} from "./command-shape.js";
import { unknownCommandMessage } from "./command-suggestion.js";
import { CREATE_KINDS } from "./create-kinds.js";
import { COMMAND_NAMES, HELP_PAGES } from "./help.js";
import { testDeps } from "./testing/cli-deps.js";

// The dep each service's name alone runs.
const SERVICE_STARTS: Record<keyof typeof SERVICES, keyof CliDeps> = {
  web: "web",
  daemon: "daemon",
  mcp: "mcp",
};

const commands = createCli(testDeps()).commands;
const takesAction = (command: (typeof commands)[number]) => command.args[0]?.value === "action";
const serviceActions: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(SERVICES));
const actionLists: ReadonlyMap<string, readonly string[]> = new Map([
  ...Object.entries(AREAS),
  ...serviceActions,
]);
const areaOrService = (name: string) => actionLists.get(name);
const isAreaOrService = (name: string): name is AreaOrService => actionLists.has(name);
const contentCommands = commands.filter(
  (command) => !areaOrService(command.name) && command.name !== "setup",
);

/** What `nido <argv>` prints with every dep left out, run as the CLI runs it. */
async function run(argv: string[]) {
  const output: string[] = [];
  const errors: string[] = [];
  let exitCode = 0;
  const cli = createCli(
    testDeps({
      printError: (message: string) => void errors.push(message),
      setExitCode: (code: number) => void (exitCode = code),
    }),
  );
  const originalInfo = console.info;
  console.info = (...args: unknown[]) => void output.push(args.map(String).join(" "));
  try {
    // `--help` prints while parsing; anything else runs the matched command.
    cli.parse(["bun", "nido", ...argv, "--color", "never"], { run: false });
    if (!cli.options.help) await cli.runMatchedCommand();
  } finally {
    console.info = originalInfo;
  }
  return { output: output.join("\n"), errors, exitCode };
}

describe("CLI command shape", () => {
  it("lists every command with actions as an area or a service, and only those", () => {
    for (const command of commands) {
      expect({ command: command.name, takesAction: takesAction(command) }).toEqual({
        command: command.name,
        takesAction: areaOrService(command.name) !== undefined,
      });
    }
    for (const name of [...Object.keys(AREAS), ...Object.keys(SERVICES)]) {
      expect(commands.find((command) => command.name === name)?.args[0]?.value).toBe("action");
    }
  });

  it("has `undo` and `recover` as content commands that take a change's ID and --nest", () => {
    for (const name of ["undo", "recover"]) {
      const command = commands.find((candidate) => candidate.name === name);
      expect(command?.args.map((arg) => arg.value)).toEqual(["id"]);
      expect(Boolean(command?.hasOption("nest"))).toBe(true);
    }
  });

  it("gives every content command --nest", () => {
    // Bare `create` only prints help or refuses an unknown kind; each kind's command takes --nest.
    for (const command of contentCommands.filter(({ name }) => name !== "create")) {
      expect({ command: command.name, nest: Boolean(command.hasOption("nest")) }).toEqual({
        command: command.name,
        nest: true,
      });
    }
  });

  it("names commands and actions with one lowercase word", () => {
    for (const command of commands) {
      const [name, kind, ...rest] = command.name.split(" ");
      // The kind of item to create is its argument, routed to its own command.
      if (kind !== undefined) {
        expect({ name, kind, rest }).toEqual({
          name: "create",
          kind: CREATE_KINDS.find((known) => known === kind) ?? "a create kind",
          rest: [],
        });
      }
      for (const word of [name, ...command.aliasNames]) expect(word).toMatch(/^[a-z]+$/);
    }
    for (const actions of [...Object.values(AREAS), ...Object.values(SERVICES)]) {
      for (const action of actions) expect(action).toMatch(/^[a-z]+$/);
    }
  });

  it("uses only listed action words, and no run or start for a service", () => {
    const used = new Set([...Object.values(AREAS), ...Object.values(SERVICES)].flat());
    expect([...used].filter((word) => !ACTION_WORDS.includes(word))).toEqual([]);
    // A word nothing uses anymore leaves the list.
    expect(ACTION_WORDS.filter((word) => !used.has(word))).toEqual([]);
    for (const [service, actions] of Object.entries(SERVICES)) {
      const starts = actions.filter((action) => action === "run" || action === "start");
      expect({ service, starts }).toEqual({ service, starts: [] });
    }
  });

  it("shows every command in help, and only real ones", () => {
    const names = commands.flatMap((command) => [command.name, ...command.aliasNames]);
    const topLevel = new Set(names.map((name) => name.split(" ")[0]));
    const helpTopLevel = new Set(COMMAND_NAMES.map((name) => name.split(" ")[0]));
    expect([...helpTopLevel].sort()).toEqual([...topLevel].sort());
    expect([...HELP_PAGES].sort()).toEqual(commands.map((command) => command.name).sort());
  });

  it("starts a service when its name is typed alone", async () => {
    for (const [service, start] of Object.entries(SERVICE_STARTS)) {
      const started: string[] = [];
      let exitCode = 0;
      const cli = createCli(
        testDeps({
          [start]: () => void started.push(service),
          setExitCode: (code: number) => void (exitCode = code),
        }),
      );
      cli.parse(["bun", "nido", service], { run: false });
      await cli.runMatchedCommand();
      expect({ started, exitCode }).toEqual({ started: [service], exitCode: 0 });
    }
  });

  it("prints an area's help when it's typed alone", async () => {
    for (const area of Object.keys(AREAS)) {
      const help = await run([area, "--help"]);
      const alone = await run([area]);
      expect({ area, ...alone }).toEqual({ area, ...help, errors: [], exitCode: 0 });
      expect(help.output).toContain("Usage:");
    }
  });

  it("refuses a wrong action of an area or a service with the shared line", async () => {
    const typedNames = commands.flatMap(({ name, aliasNames }) =>
      isAreaOrService(name) ? [name, ...aliasNames].map((typed) => ({ typed, name })) : [],
    );
    for (const { typed, name } of typedNames) {
      const { errors, exitCode } = await run([typed, "bogus"]);
      expect({ typed, errors, exitCode }).toEqual({
        typed,
        errors: [wrongActionMessage(name, typed, "bogus")],
        exitCode: 1,
      });
    }
  });

  it("refuses an old name like an unknown command, naming its new one", () => {
    const names = new Set(commands.flatMap((command) => [command.name, ...command.aliasNames]));
    const helpNames = new Set([...COMMAND_NAMES, ...HELP_PAGES]);
    for (const [oldName, newName] of OLD_NAMES) {
      const typed = oldName.split(" ");
      const errors: string[] = [];
      let exitCode = 0;
      const cli = createCli(
        testDeps({
          printError: (line: string) => void errors.push(stripVTControlCharacters(line)),
          setExitCode: (code: number) => void (exitCode = code),
        }),
      );
      cli.parse(["bun", "nido", ...typed]);
      expect({
        oldName,
        command: names.has(oldName),
        inHelp: helpNames.has(oldName),
        exitCode,
        errors,
      }).toEqual({
        oldName,
        command: false,
        inHelp: false,
        exitCode: 1,
        errors: [unknownCommandMessage(oldName, typed, COMMAND_NAMES, OLD_NAMES)],
      });
      expect(errors[0]).toContain(`Did you mean \`nido ${newName}\`?`);
      expect(COMMAND_NAMES).toContain(newName);
    }
  });
});
