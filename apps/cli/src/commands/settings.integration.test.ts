import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSettings, SETTING_KEYS } from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { parseCliValue, runSettingsCommand, type SettingsAction } from "./settings.js";

/** One setting's row in `nido settings list`: keys padded to the longest one, then the value and its source. */
const row = (key: string, value: string, source: string) =>
  `${key.padEnd(Math.max(...SETTING_KEYS.map((each) => each.length)))}  ${value}  (${source})`;

let root = "";
let homePath = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-settings-"));
  homePath = join(root, "home");
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), homePath);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Every env comes from temporaryLocatorEnv, so no test reads the real config locator.
async function run(action: SettingsAction, args: string[], runEnv = env) {
  const out: string[] = [];
  const err: string[] = [];
  const result = { out, err, exitCode: 0 };
  await runSettingsCommand(action, args, {
    env: runEnv,
    print: (line) => result.out.push(line),
    printError: (line) => result.err.push(line),
    setExitCode: (code) => {
      result.exitCode = code;
    },
  });
  return result;
}

describe("nido settings", () => {
  test("reads values as JSON first, then as plain text", () => {
    expect(parseCliValue("nido-dark")).toBe("nido-dark");
    expect(parseCliValue('"nido-dark"')).toBe("nido-dark");
    expect(parseCliValue('{"nido-default":{}}')).toEqual({ "nido-default": {} });
    expect(parseCliValue("true")).toBe(true);
  });

  test("set, get and unset round-trip through settings.json", async () => {
    expect(await run("set", ["appearance.theme", "nido-dark"])).toEqual({
      out: ['Set appearance.theme to "nido-dark".'],
      err: [],
      exitCode: 0,
    });
    expect(await readFile(join(homePath, ".nido", "settings", "settings.json"), "utf8")).toBe(
      '{\n  "appearance.theme": "nido-dark"\n}\n',
    );
    expect((await run("get", ["appearance.theme"])).out).toEqual(['"nido-dark"']);
    expect((await run("unset", ["appearance.theme"])).out).toEqual([
      'Removed appearance.theme. It now uses the default, "nido-light".',
    ]);
  });

  test("set and unset save the CLI's own value for a key a client may set, and nothing else changes", async () => {
    const settingsPath = join(homePath, ".nido", "settings", "settings.json");
    const webBefore = (await readSettings(homePath, { client: "web" })).values;

    expect(await run("set", ["files.hideDotfiles", "false"])).toEqual({
      out: ["Set files.hideDotfiles to false."],
      err: [],
      exitCode: 0,
    });
    expect(await readFile(settingsPath, "utf8")).toBe(
      '{\n  "[cli]": {\n    "files.hideDotfiles": false\n  }\n}\n',
    );
    expect((await readSettings(homePath, { client: "cli" })).values["files.hideDotfiles"]).toBe(
      false,
    );
    expect((await readSettings(homePath, { client: "web" })).values).toEqual(webBefore);

    expect((await run("get", ["files.hideDotfiles"])).out).toEqual(["false"]);
    const list = await run("list", []);
    expect(list.out).toContain(row("files.hideDotfiles", "false", "client"));

    expect((await run("unset", ["files.hideDotfiles"])).out).toEqual([
      "Removed files.hideDotfiles. It now uses the default, true.",
    ]);
    expect(await readFile(settingsPath, "utf8")).not.toContain("[cli]");
    expect((await run("get", ["files.hideDotfiles"])).out).toEqual(["true"]);
  });

  test("unset of a CLI value falls back to the shared value without calling it the default", async () => {
    await mkdir(join(homePath, ".nido", "settings"));
    await writeFile(
      join(homePath, ".nido", "settings", "settings.json"),
      '{\n  "files.hideDotfiles": false,\n  "[cli]": { "files.hideDotfiles": true }\n}\n',
    );
    expect((await run("unset", ["files.hideDotfiles"])).out).toEqual([
      "Removed files.hideDotfiles. It now uses false.",
    ]);
  });

  test("a key clients can't differ on is saved at the top level", async () => {
    await run("set", ["source.warnAboveMB", "2"]);
    expect(await readFile(join(homePath, ".nido", "settings", "settings.json"), "utf8")).toBe(
      '{\n  "source.warnAboveMB": 2\n}\n',
    );
    expect((await readSettings(homePath, { client: "web" })).values["source.warnAboveMB"]).toBe(2);
  });

  test("refuses a Download-only limit below the warning limit with exit code 1", async () => {
    await run("set", ["source.warnAboveMB", "5"]);
    const file = join(homePath, ".nido", "settings", "settings.json");
    const before = await readFile(file, "utf8");
    const result = await run("set", ["source.downloadOnlyAboveMB", "4"]);
    expect(result.exitCode).toBe(1);
    expect(result.out).toEqual([]);
    expect(result.err).toEqual([
      "Unable to set source.downloadOnlyAboveMB lower than the warning limit (5 MB).",
    ]);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  test("list shows each value, where it came from, its description and its choices", async () => {
    await run("set", ["appearance.theme", "nido-dark"]);
    const { out } = await run("list", []);
    expect(out[0]).toBe(row("appearance.theme", '"nido-dark"', "file"));
    expect(out[1]?.trim()).toBe(
      "Color theme ID, or system to follow the system's light or dark mode. Nido ships nido-light and nido-dark.",
    );
    expect(out[2]?.trim()).toBe("Choices: Light (nido-light), Dark (nido-dark), System (system)");
    expect(out.map((line) => line.trim())).toContain("Choices: Nido default (nido-default)");
    // Icon overrides have no fixed list of values, so the next setting follows its description.
    const overrides = out.findIndex((line) => line.startsWith("appearance.iconOverrides"));
    expect(out[overrides + 2]).toStartWith("files.hideDotfiles ");
    expect(out).toContain(row("appearance.fileIconTheme", '"modern-file-icons"', "default"));
  });

  test("refuses bad input with exit code 1 and leaves the disk alone", async () => {
    for (const [action, args, message] of [
      ["set", ["appearance.theme", "dark"], "appearance.theme:"],
      ["set", ["appearance.themes", "nido-dark"], 'Unknown setting "appearance.themes"'],
      ["get", ["appearance.themes"], 'Unknown setting "appearance.themes"'],
      ["set", ["appearance.theme"], "Usage: `nido settings set <key> <value>`"],
      ["get", [], "Usage: `nido settings get <key>`"],
      ["list", ["appearance.theme"], "Usage: `nido settings list`"],
    ] as const) {
      const result = await run(action, [...args]);
      expect(result.exitCode).toBe(1);
      expect(result.err.join("\n")).toContain(message);
    }
    expect(await run("validate", [])).toMatchObject({
      out: ["No settings.json yet; every setting uses its default."],
      exitCode: 0,
    });
  });

  test("validate reports a broken file and set refuses to touch it", async () => {
    await mkdir(join(homePath, ".nido", "settings"));
    await writeFile(
      join(homePath, ".nido", "settings", "settings.json"),
      '{\n  "appearance.theme": "nido-dark"\n  "x": 1\n}\n',
    );

    const validate = await run("validate", []);
    expect(validate.exitCode).toBe(1);
    expect(validate.err[0]).toBe("settings.json has errors.");
    expect(validate.err[1]).toContain("line 3");

    const set = await run("set", ["appearance.theme", "nido-dark"]);
    expect(set.exitCode).toBe(1);
    expect(set.err[0]).toContain("Fix settings.json first; nothing was changed.");
  });

  test("get and list never pass defaults off as the user's settings when the file is broken", async () => {
    await mkdir(join(homePath, ".nido", "settings"));
    await writeFile(
      join(homePath, ".nido", "settings", "settings.json"),
      '{\n  "appearance.theme": "nido-dark"\n  "x": 1\n}\n',
    );

    const get = await run("get", ["appearance.theme"]);
    expect(get.out).toEqual([]);
    expect(get.exitCode).toBe(1);
    expect(get.err[0]).toBe(
      "settings.json has errors, so Nido is using the default `nido-light` until it's fixed. Run `nido settings validate` to see them.",
    );
    expect(get.err[1]).toContain("line 3");

    const list = await run("list", []);
    expect(list.exitCode).toBe(1);
    expect(list.err[0]).toBe(
      "settings.json has errors, so settings marked (default) use their defaults until it's fixed. Run `nido settings validate` to see them.",
    );
    expect(list.out[0]).toBe(row("appearance.theme", '"nido-light"', "default"));
  });

  test("get still prints a value that came from the file when another setting is broken", async () => {
    await mkdir(join(homePath, ".nido", "settings"));
    await writeFile(
      join(homePath, ".nido", "settings", "settings.json"),
      '{\n  "appearance.theme": "nido-dark",\n  "appearance.fileIconTheme": "nope"\n}\n',
    );

    expect(await run("get", ["appearance.theme"])).toEqual({
      out: ['"nido-dark"'],
      err: [],
      exitCode: 0,
    });
    const broken = await run("get", ["appearance.fileIconTheme"]);
    expect(broken.out).toEqual([]);
    expect(broken.exitCode).toBe(1);
    expect(broken.err[0]).toContain("using the default `modern-file-icons`");
  });

  test("needs a Home except for schema", async () => {
    const noLocator = temporaryLocatorEnv(join(root, "no-config"));
    const result = await run("list", [], noLocator);
    expect(result.exitCode).toBe(1);
    expect(result.err).toEqual(["No Nido Home is set up yet. Run `nido setup`."]);
    const schema = await run("schema", [], noLocator);
    expect(schema.exitCode).toBe(0);
    expect(JSON.parse(schema.out.join("\n"))).toMatchObject({ type: "object" });
  });
});
