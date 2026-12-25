import { describe, expect, test } from "bun:test";
import { parseServiceStatus, planUserService, type ServiceSpec } from "./user-service.js";

const spec: ServiceSpec = {
  unit: "nido-web",
  label: "com.nido.web",
  description: "Nido Web app",
  command: ["/usr/bin/bun", "--env-file=/u/web.env", "/opt/nido/a b/index.ts", "--port", "6436"],
  workingDirectory: "/opt/nido/a b",
};

describe("planUserService", () => {
  test("writes a systemd user unit with the name, description, folder and command", () => {
    const plan = planUserService(spec, "linux", "/u/nido-web.service");
    expect(plan?.content).toBe(
      [
        "[Unit]",
        "Description=Nido Web app",
        "After=default.target",
        "",
        "[Service]",
        "Type=simple",
        "WorkingDirectory=/opt/nido/a b",
        'ExecStart="/usr/bin/bun" "--env-file=/u/web.env" "/opt/nido/a b/index.ts" --port "6436"',
        "Restart=on-failure",
        "RestartSec=2",
        "",
        "[Install]",
        "WantedBy=default.target",
        "",
      ].join("\n"),
    );
    expect(plan?.activateCommands).toEqual([
      { file: "systemctl", args: ["--user", "daemon-reload"] },
      { file: "systemctl", args: ["--user", "enable", "--now", "nido-web.service"] },
    ]);
    expect(plan?.stopCommands).toEqual([
      { file: "systemctl", args: ["--user", "stop", "nido-web.service"] },
    ]);
    expect(plan?.deactivateCommands[0]).toEqual({
      file: "systemctl",
      args: ["--user", "disable", "--now", "nido-web.service"],
    });
  });

  test("writes a LaunchAgent with the label, folder and command", () => {
    const plan = planUserService(spec, "darwin", "/u/com.nido.web.plist");
    expect(plan?.content).toContain("<key>Label</key><string>com.nido.web</string>");
    expect(plan?.content).toContain(
      [
        "  <array>",
        "    <string>/usr/bin/bun</string>",
        "    <string>--env-file=/u/web.env</string>",
        "    <string>/opt/nido/a b/index.ts</string>",
        "    <string>--port</string>",
        "    <string>6436</string>",
        "  </array>",
        "  <key>WorkingDirectory</key><string>/opt/nido/a b</string>",
        "  <key>RunAtLoad</key><true/>",
      ].join("\n"),
    );
    expect(plan?.activateCommands[0]?.args[0]).toBe("bootstrap");
    expect(plan?.stopCommands[0]?.args[0]).toBe("bootout");
    expect(plan?.statusCommand.args[1]).toEndWith("/com.nido.web");
  });

  test("has no plan on a platform without systemd or launchd", () => {
    expect(planUserService(spec, "win32", "C:\\x")).toBeNull();
  });
});

describe("parseServiceStatus", () => {
  test("reads systemd's state and process", () => {
    expect(parseServiceStatus("linux", "MainPID=4242\nActiveState=active\n")).toEqual({
      running: true,
      pid: 4242,
    });
    expect(parseServiceStatus("linux", "MainPID=0\nActiveState=inactive\n")).toEqual({
      running: false,
      pid: null,
    });
    // Between two starts after a crash: no process yet.
    expect(parseServiceStatus("linux", "MainPID=0\nActiveState=activating\n")).toEqual({
      running: false,
      pid: null,
    });
  });

  test("reads launchd's state and process", () => {
    const output = "gui/501/com.nido.web = {\n\tstate = running\n\tpid = 977\n}\n";
    expect(parseServiceStatus("darwin", output)).toEqual({ running: true, pid: 977 });
    expect(
      parseServiceStatus("darwin", "gui/501/com.nido.web = {\n\tstate = waiting\n}\n"),
    ).toEqual({ running: false, pid: null });
  });
});
