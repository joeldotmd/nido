import { nidoCopyAt, requireHomePath } from "@nido/core";
import { danger, path as pathStyle, successStrong } from "../ui/style.js";
import { noBrowserLine } from "./web-pair.js";
import { COPY_FOLDER, webServiceSystem } from "./web.js";
import {
  installWebService,
  isWebServiceInstalled,
  readWebServiceStatus,
  restartWebService,
  stopWebService,
  uninstallWebService,
  WEB_ADDRESS,
  webServiceErrorLine,
  webServiceStatusLines,
  type WebServiceAction,
  type WebServiceSystem,
} from "./web-service.js";

export type WebServiceCommandDeps = {
  env: Readonly<Record<string, string | undefined>>;
  /** The copy of Nido this command runs from. */
  copyFolder: string;
  system: WebServiceSystem;
  print(line: string): void;
  printError(line: string): void;
  setExitCode(code: number): void;
};

/** `nido web <install|status|stop|restart|uninstall>`: the Web app's background service. */
export async function runWebServiceCommand(
  action: WebServiceAction,
  deps: WebServiceCommandDeps,
): Promise<void> {
  const { system, print } = deps;
  const printNoBrowser = async (homePath: string) => {
    const line = await noBrowserLine(homePath, deps.env);
    if (line !== null) print(line);
  };
  try {
    if (action === "install") {
      // The service reads the saved Home when it starts, so there has to be one.
      const homePath = await requireHomePath({ env: deps.env });
      const plan = await installWebService(await nidoCopyAt(deps.copyFolder), deps.env, system);
      print(successStrong(`Web app service installed and running: ${pathStyle(plan.targetPath)}`));
      print(`Web app: ${WEB_ADDRESS}`);
      await printNoBrowser(homePath);
      return;
    }
    if (action === "restart") {
      await restartWebService(system);
      print(successStrong("Web app service restarted."));
      print(`Web app: ${WEB_ADDRESS}`);
      await printNoBrowser(await requireHomePath({ env: deps.env }));
      return;
    }
    if (action === "stop") {
      print(
        (await stopWebService(system))
          ? "Web app service stopped."
          : "Web app service isn't running.",
      );
      return;
    }
    if (action === "uninstall") {
      if (!isWebServiceInstalled(system)) {
        print("Web app service isn't installed.");
        return;
      }
      const plan = await uninstallWebService(system);
      print(successStrong(`Web app service removed: ${pathStyle(plan.targetPath)}`));
      return;
    }
    for (const line of webServiceStatusLines(await readWebServiceStatus(system))) print(line);
  } catch (error) {
    deps.printError(
      danger(webServiceErrorLine(action, error instanceof Error ? error.message : String(error))),
    );
    deps.setExitCode(1);
  }
}

export function webServiceControl(action: WebServiceAction): Promise<void> {
  return runWebServiceCommand(action, {
    env: process.env,
    copyFolder: COPY_FOLDER,
    system: webServiceSystem(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    setExitCode: (code) => {
      process.exitCode = code;
    },
  });
}
