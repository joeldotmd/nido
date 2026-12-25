import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { homeLocatorPath } from "@nido/core";
import { DaemonTimeoutError, isDaemonInstalled } from "@nido/daemon";
import { temporaryLocatorEnv } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { fakeWebService } from "../testing/fake-web-service.js";
import { useHome, type HomeMonitor, type HomeWebApp } from "./home.js";
import { isWebServiceRunning, restartWebService } from "./web-service.js";

let root = "";
let env: Record<string, string> = {};
let locatorPath = "";

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-home-"));
  // The locator lands in the temporary folder, so no test reads or writes the real one.
  env = temporaryLocatorEnv(join(root, "config"));
  locatorPath = homeLocatorPath(env)!;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function makeHome(name: string): Promise<string> {
  const homePath = join(root, name);
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
  return homePath;
}

const NO_MONITOR_WARNING =
  "The background monitor isn't installed, so history and the IDs of moved files won't stay up to date. Run `nido daemon install` to install it.";

/** A monitor that isn't installed, so no test touches the real service. */
const noMonitor: HomeMonitor = {
  isInstalled: () => false,
  move: async () => {
    throw new Error("not installed");
  },
};

/** A Web app service that isn't installed. */
const noWebApp: HomeWebApp = {
  isRunning: async () => false,
  restart: async () => {
    throw new Error("not installed");
  },
};

async function run(path: string, monitor: HomeMonitor = noMonitor, webApp: HomeWebApp = noWebApp) {
  const result: { out: string[]; err: string[]; exitCode: number } = {
    out: [],
    err: [],
    exitCode: 0,
  };
  await useHome(path, {
    env,
    cwd: root,
    print: (line) => result.out.push(line),
    printError: (line) => result.err.push(line),
    setExitCode: (code) => {
      result.exitCode = code;
    },
    monitor,
    webApp,
  });
  return result;
}

async function savedHomePath(): Promise<unknown> {
  return JSON.parse(await readFile(locatorPath, "utf8")).homePath;
}

describe("nido home use", () => {
  test("saves a Home given relative to the current folder, and warns with no monitor installed", async () => {
    const homePath = await makeHome("my-home");
    expect(await run("my-home")).toEqual({
      out: [`Nido now uses your Home at ${homePath}.`, `Saved in ${locatorPath}`],
      err: [NO_MONITOR_WARNING],
      exitCode: 0,
    });
    expect(await savedHomePath()).toBe(homePath);
  });

  test("shows the Home and the locator in the path style when color is on", async () => {
    const homePath = await makeHome("my-home");
    configureCliColor("always");
    const { out } = await run(homePath).finally(() => configureCliColor("never"));
    // The sentence's green picks up again after the path.
    expect(out).toEqual([
      `\u001B[32mNido now uses your Home at \u001B[36m${homePath}\u001B[32m.\u001B[39m`,
      `\u001B[2mSaved in \u001B[36m${locatorPath}\u001B[39m\u001B[22m`,
    ]);
  });

  test("saves the Home and only warns on a platform with no background monitor", async () => {
    const homePath = await makeHome("my-home");
    const unsupported: HomeMonitor = {
      ...noMonitor,
      isInstalled: () => isDaemonInstalled({ platform: "aix" }),
    };
    expect(await run(homePath, unsupported)).toEqual({
      out: [`Nido now uses your Home at ${homePath}.`, `Saved in ${locatorPath}`],
      err: [NO_MONITOR_WARNING],
      exitCode: 0,
    });
    expect(await savedHomePath()).toBe(homePath);
  });

  test("refuses a folder that isn't a Home and leaves the locator alone", async () => {
    const homePath = await makeHome("my-home");
    await run(homePath);
    const notAHome = join(root, "plain");
    await mkdir(notAHome);
    expect(await run(notAHome)).toEqual({
      out: [],
      err: [`Unable to use \`${notAHome}\`: it isn't a Home (it has no \`.nido/home.json\`).`],
      exitCode: 1,
    });
    expect(await savedHomePath()).toBe(homePath);
  });

  test("replaces an earlier Home, and keeps a locator in another format as a backup", async () => {
    await run(await makeHome("first"));
    const second = await makeHome("second");
    await run(second);
    expect(await savedHomePath()).toBe(second);

    await writeFile(locatorPath, "not json");
    const { out } = await run(second);
    expect(out.at(-1)).toStartWith("Old Home location file kept as: home.json.");
    expect((await readdir(dirname(locatorPath))).length).toBe(2);
  });

  test("moves an installed background monitor from the Home saved before", async () => {
    const first = await makeHome("first");
    await run(first);
    const second = await makeHome("second");
    const moves: Array<[string | null, string]> = [];
    const result = await run(second, {
      isInstalled: () => true,
      move: async (fromHome, toHome) => {
        moves.push([fromHome, toHome]);
      },
    });
    expect(moves).toEqual([[first, second]]);
    expect(result).toEqual({
      out: [
        `Nido now uses your Home at ${second}.`,
        `Saved in ${locatorPath}`,
        "The background monitor now runs for this Home.",
      ],
      err: [],
      exitCode: 0,
    });
  });

  test("keeps the new Home saved when the background monitor can't be moved", async () => {
    const homePath = await makeHome("my-home");
    const result = await run(homePath, {
      isInstalled: () => true,
      move: async (fromHome) => {
        expect(fromHome).toBeNull();
        throw new DaemonTimeoutError("start", 5000);
      },
    });
    expect(result.err).toEqual(["Unable to start the background monitor within 5 seconds."]);
    expect(result.exitCode).toBe(1);
    expect(await savedHomePath()).toBe(homePath);
  });

  test("says what failed when moving the background monitor fails for another reason", async () => {
    const homePath = await makeHome("my-home");
    const result = await run(homePath, {
      isInstalled: () => true,
      move: async () => {
        throw new Error("Command failed: systemctl --user enable --now nido-daemon.service");
      },
    });
    expect(result.err).toEqual([
      "Unable to move the background monitor to this Home: Command failed: systemctl --user enable --now nido-daemon.service",
    ]);
    expect(result.exitCode).toBe(1);
    expect(await savedHomePath()).toBe(homePath);
  });

  test("says the service isn't installed when it goes missing before the move", async () => {
    const homePath = await makeHome("my-home");
    const result = await run(homePath, {
      isInstalled: () => true,
      move: async () => {
        throw new Error("Daemon not installed. Run nido daemon install first.");
      },
    });
    expect(result.err).toEqual([
      "Unable to move the background monitor to this Home: Daemon not installed. Run nido daemon install first.",
    ]);
    expect(result.exitCode).toBe(1);
  });

  test("restarts a running Web app service, so it serves the new Home", async () => {
    const service = fakeWebService(join(root, "nido-web.service"));
    await writeFile(service.targetPath!, "[Unit]\n");
    service.running = true;
    const webApp: HomeWebApp = {
      isRunning: () => isWebServiceRunning(service),
      restart: () => restartWebService(service),
    };
    const second = await makeHome("second");
    const result = await run(second, noMonitor, webApp);
    expect(service.commands).toEqual([
      "systemctl --user stop nido-web.service",
      "systemctl --user daemon-reload",
      "systemctl --user enable --now nido-web.service",
    ]);
    expect(result.out.at(-1)).toBe("The Web app service is now running for this Home.");
    expect(result.exitCode).toBe(0);
  });

  test("keeps the new Home saved when the Web app service can't restart", async () => {
    const service = fakeWebService(join(root, "nido-web.service"));
    await writeFile(service.targetPath!, "[Unit]\n");
    service.running = true;
    service.neverAnswers = true;
    const second = await makeHome("second");
    const result = await run(second, noMonitor, {
      isRunning: () => isWebServiceRunning(service),
      restart: () => restartWebService(service),
    });
    expect(await savedHomePath()).toBe(second);
    expect(result.err.at(-1)).toBe(
      "Unable to start the Web app service within 0.3 seconds. Run `nido web status` to check.",
    );
    expect(result.exitCode).toBe(1);
  });

  test("leaves a stopped Web app service stopped", async () => {
    const service = fakeWebService(join(root, "nido-web.service"));
    await writeFile(service.targetPath!, "[Unit]\n");
    const second = await makeHome("second");
    const result = await run(second, noMonitor, {
      isRunning: () => isWebServiceRunning(service),
      restart: () => restartWebService(service),
    });
    expect(service.commands).toEqual([]);
    expect(service.running).toBe(false);
    expect(result.out.join("\n")).not.toContain("Web app service");
    expect(result.exitCode).toBe(0);
  });
});
