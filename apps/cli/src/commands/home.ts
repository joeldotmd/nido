import { basename, resolve } from "node:path";
import {
  homeLocatorPath,
  isNidoHome,
  notAHomeMessage,
  readHomeLocator,
  saveHomeLocator,
} from "@nido/core";
import { DaemonTimeoutError } from "@nido/daemon";
import { webServiceErrorLine } from "./web-service.js";
import { danger, path as pathStyle, secondary, success, warning } from "../ui/style.js";

export type HomeCommandDeps = {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  print(line: string): void;
  printError(line: string): void;
  setExitCode(code: number): void;
  /** The background monitor's service. Tests pass a fake, so they never touch the real one. */
  monitor: HomeMonitor;
  /** The Web app's service, the same way. */
  webApp: HomeWebApp;
};

export type HomeWebApp = {
  /** Whether the installed service runs. A stopped one reads the new Home when it next starts. */
  isRunning(): Promise<boolean>;
  /** Restarts the installed service, so its API reads the new Home. */
  restart(): Promise<void>;
};

export type HomeMonitor = {
  isInstalled(): boolean;
  /** Stops the monitor for `fromHome` (null when none was saved) and runs it for `toHome`. */
  move(fromHome: string | null, toHome: string): Promise<void>;
};

const NO_MONITOR_WARNING =
  "The background monitor isn't installed, so history and the IDs of moved files won't stay up to date. Run `nido daemon install` to install it.";

/**
 * `nido home use <path>`: save this account's Home in the same locator as `nido setup`. Move an
 * installed monitor to the new Home using this copy of Nido. Otherwise warn and leave installation
 * to `nido setup` or `nido daemon install`. Restart a running Web app service because its API reads
 * the saved Home only at startup.
 */
export async function useHome(path: string, deps: HomeCommandDeps): Promise<void> {
  try {
    const homePath = resolve(deps.cwd, path);
    if (!(await isNidoHome(homePath))) {
      throw new Error(notAHomeMessage(homePath));
    }
    const locatorPath = homeLocatorPath(deps.env);
    if (!locatorPath) {
      throw new Error("Unable to find this account's config folder, so the Home can't be saved.");
    }
    const fromHome = await savedHomePath(locatorPath);
    const { backupPath } = await saveHomeLocator(locatorPath, homePath);
    deps.print(success(`Nido now uses your Home at ${pathStyle(homePath)}.`));
    deps.print(secondary(`Saved in ${pathStyle(locatorPath)}`));
    if (backupPath) {
      deps.print(secondary(`Old Home location file kept as: ${pathStyle(basename(backupPath))}`));
    }
    if (deps.monitor.isInstalled()) await moveMonitor(fromHome, homePath, deps);
    else deps.printError(warning(NO_MONITOR_WARNING));
    if (await deps.webApp.isRunning()) await restartWebApp(deps);
  } catch (error) {
    deps.printError(danger(error instanceof Error ? error.message : String(error)));
    deps.setExitCode(1);
  }
}

/** The Home saved before this command, or null when there's none or it can't be read. */
async function savedHomePath(locatorPath: string): Promise<string | null> {
  const locator = await readHomeLocator(locatorPath).catch(() => null);
  return locator?.status === "ok" || locator?.status === "older" ? locator.homePath : null;
}

async function moveMonitor(
  fromHome: string | null,
  toHome: string,
  deps: HomeCommandDeps,
): Promise<void> {
  try {
    await deps.monitor.move(fromHome, toHome);
    deps.print(success("The background monitor now runs for this Home."));
  } catch (error) {
    // A timeout already says what failed. Anything else gets the move as its context.
    const message =
      error instanceof DaemonTimeoutError
        ? error.message
        : `Unable to move the background monitor to this Home: ${error instanceof Error ? error.message : String(error)}`;
    deps.printError(danger(message));
    deps.setExitCode(1);
  }
}

async function restartWebApp(deps: HomeCommandDeps): Promise<void> {
  try {
    await deps.webApp.restart();
    deps.print(success("The Web app service is now running for this Home."));
  } catch (error) {
    deps.printError(
      danger(
        webServiceErrorLine("restart", error instanceof Error ? error.message : String(error)),
      ),
    );
    deps.setExitCode(1);
  }
}
