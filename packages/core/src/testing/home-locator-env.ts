import { homeLocatorPath, saveHomeLocator } from "../setup/home-locator.js";

/**
 * Redirect config and state on every supported platform so tests can't reach the real locator or
 * monitor files.
 */
export function temporaryLocatorEnv(dir: string): Record<string, string> {
  return {
    XDG_CONFIG_HOME: dir,
    XDG_STATE_HOME: dir,
    HOME: dir,
    APPDATA: dir,
    LOCALAPPDATA: dir,
    USERPROFILE: dir,
  };
}

/** Pass an env from `temporaryLocatorEnv`, so the test Home never overwrites the real locator. */
export async function useTemporaryHome(
  env: Record<string, string>,
  homePath: string,
): Promise<Record<string, string>> {
  // No system home folder fallback: an env without its own config folder must fail, not land in
  // the real one.
  const locatorPath = homeLocatorPath(env, process.platform, () => "");
  if (!locatorPath) throw new Error("useTemporaryHome needs an env from temporaryLocatorEnv.");
  await saveHomeLocator(locatorPath, homePath);
  return env;
}
