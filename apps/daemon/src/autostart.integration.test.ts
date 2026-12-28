import { describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { hostileFolder } from "@nido/core/testing";
import {
  installDaemonAutostart,
  planDaemonAutostart,
  readWindowsLauncherHome,
  uninstallDaemonAutostart,
} from "./autostart.js";

const execFileAsync = promisify(execFile);

describe("daemon autostart planning", () => {
  test("Windows startup launcher restarts failures but not intentional clean stops", () => {
    const plan = planDaemonAutostart({
      homePath: "C:\\Users\\test\\nido",
      entryPath: "C:\\repo\\apps\\daemon\\src\\index.ts",
      bunPath: "C:\\bun\\bun.exe",
      platform: "win32",
      targetPath: "C:\\startup\\nido-daemon.cmd",
    });

    expect(plan.targetPath).toBe("C:\\startup\\nido-daemon.cmd");
    expect(plan.content).toContain(":restart");
    expect(plan.content).toContain("if %ERRORLEVEL% EQU 0 exit /b 0");
    expect(plan.content).toContain("goto restart");
    expect(plan.activateCommands).toEqual([]);
    expect(plan.startCommands).toEqual([]);
  });

  test("says the background monitor isn't supported on another platform", () => {
    // Every caller (install, uninstall, restart, home use) adds what it was doing.
    expect(() =>
      planDaemonAutostart({
        homePath: "/home/user/nido",
        entryPath: "/repo/index.ts",
        platform: "aix",
      }),
    ).toThrow(new Error("The background monitor isn't supported on aix."));
  });

  test("Linux user service auto-starts and restarts failures", () => {
    const plan = planDaemonAutostart({
      homePath: "/home/user/nido",
      entryPath: "/repo/apps/daemon/src/index.ts",
      bunPath: "/usr/bin/bun",
      platform: "linux",
      targetPath: "/tmp/nido-daemon.service",
    });

    expect(plan.content).toContain("Restart=on-failure");
    expect(plan.content).toContain("WantedBy=default.target");
    expect(plan.activateCommands).toContainEqual({
      file: "systemctl",
      args: ["--user", "enable", "--now", "nido-daemon.service"],
    });
    expect(plan.startCommands).toEqual([
      { file: "systemctl", args: ["--user", "start", "nido-daemon.service"] },
    ]);
  });

  test("macOS LaunchAgent restarts failures but allows deliberate clean stop", () => {
    const plan = planDaemonAutostart({
      homePath: "/Users/test/nido",
      entryPath: "/repo/apps/daemon/src/index.ts",
      bunPath: "/usr/local/bin/bun",
      platform: "darwin",
      targetPath: join("/tmp", "com.nido.daemon.plist"),
    });

    expect(plan.content).toContain("<key>RunAtLoad</key><true/>");
    expect(plan.content).toContain("<key>SuccessfulExit</key><false/>");
    expect(plan.content).toContain("<string>/Users/test/nido</string>");
    expect(plan.startCommands[0]?.args[0]).toBe("kickstart");
  });

  // A service often starts without the shell's `XDG_STATE_HOME`, so it's told the folder.
  test("each service passes the state folder after the Home", async () => {
    const options = {
      homePath: "/home/test/nido",
      stateFolder: "/state/nido/daemon/0123456789abcdef",
      entryPath: "/repo/apps/daemon/src/index.ts",
      bunPath: "/usr/bin/bun",
      targetPath: "/service",
    };
    expect(planDaemonAutostart({ ...options, platform: "win32" }).content).toContain(
      'run --home "/home/test/nido" --state-dir "/state/nido/daemon/0123456789abcdef"\r\n',
    );
    expect(planDaemonAutostart({ ...options, platform: "linux" }).content).toContain(
      'run --home "/home/test/nido" --state-dir "/state/nido/daemon/0123456789abcdef"\n',
    );
    expect(planDaemonAutostart({ ...options, platform: "darwin" }).content).toContain(
      [
        "    <string>--home</string>",
        "    <string>/home/test/nido</string>",
        "    <string>--state-dir</string>",
        "    <string>/state/nido/daemon/0123456789abcdef</string>",
        "  </array>",
      ].join("\n"),
    );

    const root = await mkdtemp(join(tmpdir(), "nido-daemon-autostart-"));
    try {
      const targetPath = join(root, "nido-daemon.cmd");
      await installDaemonAutostart({ ...options, platform: "win32", targetPath, activate: false });
      expect(await readWindowsLauncherHome(targetPath)).toBe("/home/test/nido");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("installs and removes an isolated autostart file without activating the OS service", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-daemon-autostart-"));
    const targetPath = join(root, "nido-daemon.cmd");
    const options = {
      homePath: "C:\\Users\\test\\nido",
      entryPath: "C:\\repo\\apps\\daemon\\src\\index.ts",
      bunPath: "C:\\bun\\bun.exe",
      platform: "win32" as const,
      targetPath,
      activate: false,
    };
    try {
      await installDaemonAutostart(options);
      expect(await readFile(targetPath, "utf8")).toContain(":restart");
      await uninstallDaemonAutostart(options);
      await expect(readFile(targetPath, "utf8")).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("this platform's service runs nothing from the folder it starts in", async () => {
    const root = await mkdtemp(join(tmpdir(), "nido-daemon-autostart-"));
    try {
      const started = join(root, "started.json");
      const entryPath = join(root, "monitor.ts");
      await writeFile(
        entryPath,
        `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(started)}, JSON.stringify([process.argv[2], process.env.FROM_FOLDER ?? null]));
`,
      );
      const targetPath = join(root, "service.cmd");
      const plan = await installDaemonAutostart({
        homePath: join(root, "home"),
        entryPath,
        targetPath,
        activate: false,
      });
      const folder = await hostileFolder(join(root, "folder"), { FROM_FOLDER: "1" });
      const [program, args] = serviceProgram(plan.content, targetPath);
      await execFileAsync(program, args, { cwd: folder.path });
      expect(JSON.parse(await readFile(started, "utf8"))).toEqual(["run", null]);
      expect(folder.preloadRan()).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function serviceProgram(content: string, targetPath: string): [string, string[]] {
  if (process.platform === "win32") return [process.env.ComSpec ?? "cmd.exe", ["/c", targetPath]];
  if (process.platform === "darwin") {
    const list = content.split("<key>ProgramArguments</key>")[1]?.split("</array>")[0] ?? "";
    const [program = "", ...args] = [...list.matchAll(/<string>(.*)<\/string>/g)].map(
      (match) => match[1] ?? "",
    );
    return [program, args];
  }
  return ["sh", ["-c", /^ExecStart=(.*)$/m.exec(content)?.[1] ?? "exit 1"]];
}
