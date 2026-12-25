import { describe, expect, test } from "bun:test";
import {
  planWebRun,
  portProblem,
  portTakenProblem,
  rangeFullProblem,
  rangeProblem,
  START_TIMEOUT_LINE,
  webPortChoices,
  type WebRunInput,
} from "./web-plan.js";

const checkout = { folder: "/home/owner/nido/.worktrees/editor", installed: false };
const installed = { folder: "/opt/nido/0123abc", installed: true };

function input(overrides: Partial<WebRunInput> = {}): WebRunInput {
  return {
    copy: checkout,
    homePath: "/home/owner/nido-home",
    version: "0.1.0",
    env: {},
    freePorts: new Set([6436, 6440, 6441, 6450, 6451]),
    apiPort: 41234,
    viteScript: "/home/owner/nido/node_modules/vite/bin/vite.js",
    trustedHosts: [],
    pid: 4242,
    ...overrides,
  };
}

describe("webPortChoices", () => {
  test("a dev build tries 6440–6449, or the range NIDO_WEB_DEV_PORTS gives", () => {
    expect(webPortChoices(false, undefined, {})).toEqual({
      ports: [6440, 6441, 6442, 6443, 6444, 6445, 6446, 6447, 6448, 6449],
      range: { first: 6440, last: 6449 },
    });
    expect(webPortChoices(false, undefined, { NIDO_WEB_DEV_PORTS: "6450-6452" })).toEqual({
      ports: [6450, 6451, 6452],
      range: { first: 6450, last: 6452 },
    });
  });

  test("an installed copy uses 6436, whatever NIDO_WEB_DEV_PORTS says", () => {
    expect(webPortChoices(true, undefined, { NIDO_WEB_DEV_PORTS: "6450-6459" })).toEqual({
      ports: [6436],
      range: null,
    });
  });

  test("--port overrides both", () => {
    expect(webPortChoices(false, "7001", { NIDO_WEB_DEV_PORTS: "6450-6459" })).toEqual({
      ports: [7001],
      range: null,
    });
    expect(webPortChoices(true, "7001", {})).toEqual({ ports: [7001], range: null });
  });

  test("refuses a port that isn't one", () => {
    for (const port of ["0", "65536", "abc", "6440.5", "-1", ""]) {
      expect(webPortChoices(false, port, {})).toEqual({ problem: portProblem(port) });
    }
    expect(portProblem("abc")).toBe(
      "Unable to use port `abc`: a port is a whole number from 1 to 65535.",
    );
  });

  test("refuses a range that isn't one", () => {
    for (const range of ["6450", "6459-6450", "a-b", "6450-70000", "6450..6459"]) {
      expect(webPortChoices(false, undefined, { NIDO_WEB_DEV_PORTS: range })).toEqual({
        problem: rangeProblem(range),
      });
    }
    expect(rangeProblem("6459-6450")).toBe(
      "Unable to read `NIDO_WEB_DEV_PORTS` (`6459-6450`): it should be a range of ports, such as `6450-6459`.",
    );
  });
});

describe("planWebRun", () => {
  test("a checkout runs a dev build: the API, Vite and the monitor, from the copy", () => {
    expect(planWebRun(input())).toEqual({
      mode: "dev",
      webPort: 6440,
      apiPort: 41234,
      processes: [
        {
          name: "api",
          args: ["--watch", "apps/api/src/index.ts", "--port", "41234"],
          env: { NIDO_TRUSTED_HOSTS: "" },
        },
        {
          name: "web",
          args: [
            "/home/owner/nido/node_modules/vite/bin/vite.js",
            "apps/web",
            "--host",
            "127.0.0.1",
            "--port",
            "6440",
            "--strictPort",
          ],
          env: { NIDO_TRUSTED_HOSTS: "", NIDO_API_PORT: "41234" },
        },
        {
          name: "monitor",
          args: ["--watch", "apps/daemon/src/dev.ts"],
          env: { NIDO_DEV_STARTER_PID: "4242" },
        },
      ],
      lines: [
        "Dev build from `/home/owner/nido/.worktrees/editor`. Using Home at `/home/owner/nido-home`.",
        "Web app: http://127.0.0.1:6440",
      ],
      stoppedLine: null,
    });
  });

  test("takes the first free port of the range", () => {
    const plan = planWebRun(input({ freePorts: new Set([6441, 6442]) }));
    expect("webPort" in plan && plan.webPort).toBe(6441);
    const agents = planWebRun(input({ env: { NIDO_WEB_DEV_PORTS: "6450-6459" } }));
    expect("webPort" in agents && agents.webPort).toBe(6450);
  });

  test("fails when the range has no free port, naming the range", () => {
    expect(planWebRun(input({ freePorts: new Set([6436, 6450]) }))).toEqual({
      problem: rangeFullProblem({ first: 6440, last: 6449 }),
    });
    expect(rangeFullProblem({ first: 6450, last: 6459 })).toBe(
      "Unable to start the Web app: ports 6450–6459 are all in use. Choose another one with `--port <n>`.",
    );
  });

  test("fails when the chosen port is taken, never moving to another", () => {
    expect(planWebRun(input({ port: "6442" }))).toEqual({ problem: portTakenProblem(6442) });
    expect(planWebRun(input({ copy: installed, freePorts: new Set([6440]) }))).toEqual({
      problem: portTakenProblem(6436),
    });
    expect(portTakenProblem(6442)).toBe(
      "Unable to start the Web app on port 6442: another program is using it.",
    );
  });

  test("a bad range fails before any port is looked at", () => {
    expect(planWebRun(input({ env: { NIDO_WEB_DEV_PORTS: "nope" } }))).toEqual({
      problem: rangeProblem("nope"),
    });
  });

  test("an installed copy runs one process: the API serving the built Web app on 6436", () => {
    expect(planWebRun(input({ copy: installed }))).toEqual({
      mode: "installed",
      webPort: 6436,
      apiPort: 6436,
      processes: [
        {
          name: "api",
          args: ["apps/api/src/index.ts", "--web-app", "apps/web/dist", "--port", "6436"],
          env: { NIDO_TRUSTED_HOSTS: "" },
        },
      ],
      lines: [
        "Nido 0.1.0, installed in `/opt/nido/0123abc`. Using Home at `/home/owner/nido-home`.",
        "Web app: http://127.0.0.1:6436",
      ],
      stoppedLine: "Web app stopped.",
    });
  });

  test("names the time limit when the Web app doesn't start", () => {
    expect(START_TIMEOUT_LINE).toBe(
      "The Web app didn't start within 60 seconds, so this dev build has stopped.",
    );
  });

  test("passes the trusted hostnames on and names them", () => {
    const plan = planWebRun(input({ trustedHosts: ["nido.example.com", ".tunnel.example"] }));
    if ("problem" in plan) throw new Error(plan.problem);
    expect(plan.lines.at(-1)).toBe("Also trusts: nido.example.com, .tunnel.example");
    for (const name of ["api", "web"]) {
      expect(plan.processes.find((p) => p.name === name)?.env.NIDO_TRUSTED_HOSTS).toBe(
        "nido.example.com,.tunnel.example",
      );
    }
    const production = planWebRun(input({ copy: installed, trustedHosts: ["nido.example.com"] }));
    if ("problem" in production) throw new Error(production.problem);
    expect(production.lines.at(-1)).toBe("Also trusts: nido.example.com");
    expect(production.processes[0]?.env.NIDO_TRUSTED_HOSTS).toBe("nido.example.com");
  });
});
