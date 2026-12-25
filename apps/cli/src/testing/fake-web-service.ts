import type { ServicePlan } from "@nido/daemon";
import type { WebServiceSystem } from "../commands/web-service.js";

export type FakeWebService = WebServiceSystem & {
  /** Every service-manager command run, as `file arg…`. */
  commands: string[];
  running: boolean;
  /** Another program on 6436. */
  portTakenByOther: boolean;
  /** Starting doesn't bring the Web app up, as when its process keeps failing. */
  neverAnswers: boolean;
};

/**
 * A service manager that only records its commands: `enable --now` or `bootstrap` starts the
 * service, `stop`, `disable` or `bootout` stops it. Nothing real is started or stopped.
 */
export function fakeWebService(
  targetPath: string,
  platform: NodeJS.Platform = "linux",
): FakeWebService {
  const fake: FakeWebService = {
    platform,
    targetPath,
    commands: [],
    running: false,
    portTakenByOther: false,
    neverAnswers: false,
    startTimeoutMs: 300,
    stopTimeoutMs: 300,
    async run(commands: ServicePlan["activateCommands"]) {
      for (const { file, args } of commands) {
        fake.commands.push([file, ...args].join(" "));
        if (args.includes("--now") && args.includes("enable")) fake.running = true;
        if (args[0] === "bootstrap") fake.running = true;
        if (["stop", "disable", "bootout"].includes(args[0] === "--user" ? args[1]! : args[0]!)) {
          fake.running = false;
        }
      }
    },
    async status() {
      return { running: fake.running, pid: fake.running ? 4242 : null };
    },
    async portTaken() {
      return fake.portTakenByOther || fake.running;
    },
    async answers() {
      return fake.running && !fake.neverAnswers;
    },
    async processFolder() {
      return "/opt/nido/abc";
    },
  };
  return fake;
}
