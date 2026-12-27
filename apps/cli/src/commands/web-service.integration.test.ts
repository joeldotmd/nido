import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeLocatorPath, saveHomeLocator, webEnvPath } from "@nido/core";
import { configureCliColor } from "../ui/style.js";
import { fakeWebService, type FakeWebService } from "../testing/fake-web-service.js";
import { runWebServiceCommand } from "./web-service-command.js";
import {
  isWebServiceRunning,
  readWebServiceStatus,
  restartWebService,
  webServiceStatusLines,
} from "./web-service.js";

let root: string;
let copyFolder: string;
let env: Record<string, string>;
let service: FakeWebService;

beforeEach(async () => {
  configureCliColor("never");
  root = await realpath(await mkdtemp(join(tmpdir(), "nido-web-service-")));
  // An installed copy with a build, as `nido-update` leaves it.
  copyFolder = join(root, "opt", "nido", "abc");
  await mkdir(join(copyFolder, "apps", "web", "dist"), { recursive: true });
  await writeFile(join(copyFolder, "apps", "web", "dist", "index.html"), "<html></html>");
  await writeFile(join(copyFolder, ".nido-installed"), "");
  const homePath = join(root, "home");
  await mkdir(join(homePath, ".nido"), { recursive: true });
  await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
  env = { HOME: root, XDG_CONFIG_HOME: join(root, "config") };
  await saveHomeLocator(homeLocatorPath(env)!, homePath);
  service = fakeWebService(join(root, "systemd", "nido-web.service"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function run(action: Parameters<typeof runWebServiceCommand>[0], folder = copyFolder) {
  const result = { out: [] as string[], err: [] as string[], exitCode: 0 };
  await runWebServiceCommand(action, {
    env,
    copyFolder: folder,
    system: service,
    print: (line) => result.out.push(line),
    printError: (line) => result.err.push(line),
    setExitCode: (code) => {
      result.exitCode = code;
    },
  });
  return result;
}

const enable = ["systemctl --user daemon-reload", "systemctl --user enable --now nido-web.service"];
const stop = "systemctl --user stop nido-web.service";

describe("nido web install", () => {
  // The unit names this computer's real paths, which systemd quoting changes on Windows. The
  // service only runs on Linux and macOS.
  test.skipIf(process.platform === "win32")(
    "writes the service for the installed copy, starts it, and waits until it answers",
    async () => {
      const result = await run("install");
      expect(result).toEqual({
        out: [
          `Web app service installed and running: ${service.targetPath}`,
          "Web app: http://127.0.0.1:6436",
          "No browser is signed in. Run `nido web pair` to add one.",
        ],
        err: [],
        exitCode: 0,
      });
      expect(service.commands).toEqual(enable);
      const unit = await readFile(service.targetPath!, "utf8");
      expect(unit).toContain("Description=Nido Web app\n");
      expect(unit).toContain(`WorkingDirectory=${copyFolder}\n`);
      expect(unit).toContain(
        `ExecStart="${process.execPath}" "--env-file=${webEnvPath(env, "linux")}" "${copyFolder}/apps/api/src/index.ts" --web-app "${copyFolder}/apps/web/dist" --port "6436"\n`,
      );
      // The Home isn't in it: the API reads the saved Home when it starts.
      expect(unit).not.toContain(join(root, "home"));
    },
  );

  test("stops the service it replaces first", async () => {
    await run("install");
    service.commands = [];
    expect((await run("install")).exitCode).toBe(0);
    expect(service.commands).toEqual([stop, ...enable]);
  });

  test("refuses a dev build, and says to run nido web", async () => {
    await rm(join(copyFolder, ".nido-installed"));
    expect(await run("install")).toEqual({
      out: [],
      err: [
        `Unable to install the Web app service: \`${copyFolder}\` is a dev build, and the service only runs the installed copy. Run \`nido web\` instead.`,
      ],
      exitCode: 1,
    });
    expect(service.commands).toEqual([]);
  });

  test("refuses a copy with no build", async () => {
    await rm(join(copyFolder, "apps", "web", "dist"), { recursive: true });
    expect((await run("install")).err).toEqual([
      `Unable to serve the Web app: no build in \`${join(copyFolder, "apps", "web", "dist")}\`. Run \`bun run build:web\` first.`,
    ]);
  });

  test("refuses when another program uses port 6436, and writes nothing", async () => {
    service.portTakenByOther = true;
    expect((await run("install")).err).toEqual([
      "Unable to start the Web app on port 6436: another program is using it.",
    ]);
    expect(service.commands).toEqual([]);
    expect(await readWebServiceStatus(service)).toEqual({ installed: false });
  });

  test("fails when the Web app doesn't answer in time", async () => {
    service.neverAnswers = true;
    expect((await run("install")).err).toEqual([
      "Unable to start the Web app service within 0.3 seconds. Run `nido web status` to check.",
    ]);
  });

  test("says Windows isn't supported yet", async () => {
    service = fakeWebService("C:\\nido-web", "win32");
    service.targetPath = null;
    expect((await run("install")).err).toEqual([
      "Unable to install the Web app service: it isn't supported on Windows yet.",
    ]);
  });
});

describe("nido web stop, restart, status and uninstall", () => {
  test("stop waits until it's down, and says when it wasn't running", async () => {
    expect((await run("stop")).out).toEqual(["Web app service isn't running."]);
    await run("install");
    service.commands = [];
    expect((await run("stop")).out).toEqual(["Web app service stopped."]);
    expect(service.commands).toEqual([stop]);
    expect((await run("stop")).out).toEqual(["Web app service isn't running."]);
  });

  test("stop fails when 6436 stays taken", async () => {
    await run("install");
    service.portTakenByOther = true;
    expect((await run("stop")).err).toEqual([
      "Unable to stop the Web app service within 0.3 seconds. Run `nido web status` to check.",
    ]);
    // Stopped, it doesn't wait for whatever else holds 6436.
    service.running = false;
    expect((await run("stop")).out).toEqual(["Web app service isn't running."]);
  });

  test("restart refuses when not installed, else stops and starts it", async () => {
    expect(await run("restart")).toEqual({
      out: [],
      err: [
        "Unable to restart the Web app service: it isn't installed. Run `nido web install` first.",
      ],
      exitCode: 1,
    });
    await run("install");
    service.commands = [];
    expect((await run("restart")).out).toEqual([
      "Web app service restarted.",
      "Web app: http://127.0.0.1:6436",
      "No browser is signed in. Run `nido web pair` to add one.",
    ]);
    expect(service.commands).toEqual([stop, ...enable]);
    // Stopped ones start too.
    await run("stop");
    expect((await run("restart")).exitCode).toBe(0);
    expect(service.running).toBe(true);
  });

  test("status says installed or not, running or not, the address and the folder", async () => {
    expect((await run("status")).out).toEqual([
      "Web app service isn't installed. Run `nido web install` to install it.",
    ]);
    await run("install");
    expect((await run("status")).out).toEqual([
      "Web app service is running from `/opt/nido/abc`.",
      "Web app: http://127.0.0.1:6436",
      "PID: 4242",
    ]);
    expect(await isWebServiceRunning(service)).toBe(true);
    await run("stop");
    expect((await run("status")).out).toEqual([
      "Web app service is installed but not running. Run `nido web restart` to start it.",
    ]);
    expect(await isWebServiceRunning(service)).toBe(false);
    expect(webServiceStatusLines({ installed: true, running: true, pid: 1, folder: null })[0]).toBe(
      "Web app service is running.",
    );
  });

  test("uninstall stops it first, then removes it", async () => {
    expect((await run("uninstall")).out).toEqual(["Web app service isn't installed."]);
    await run("install");
    service.commands = [];
    expect((await run("uninstall")).out).toEqual([
      `Web app service removed: ${service.targetPath}`,
    ]);
    expect(service.commands).toEqual([
      stop,
      "systemctl --user disable --now nido-web.service",
      "systemctl --user daemon-reload",
    ]);
    expect(await readWebServiceStatus(service)).toEqual({ installed: false });
  });

  test("restartWebService is what nido home use calls", async () => {
    await run("install");
    service.commands = [];
    await restartWebService(service);
    expect(service.commands).toEqual([stop, ...enable]);
  });
});
