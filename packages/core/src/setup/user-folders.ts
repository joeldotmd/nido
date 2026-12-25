import { homedir as systemHomedir } from "node:os";
import { isAbsolute, join } from "node:path";

/**
 * Only absolute values count: the XDG spec ignores relative ones. Background services often run
 * without a home folder in `env`, so `homedir` is the fallback, and null means nothing gave an
 * absolute path. Windows keeps config in Roaming and state in Local. macOS uses Application Support
 * for both.
 */
export function userFolder(
  kind: "config" | "state",
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
  homedir: () => string = systemHomedir,
): string | null {
  const configured = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value && isAbsolute(value) ? value : undefined;
  };
  const systemHome = (): string | undefined => {
    let value: string;
    try {
      value = homedir().trim();
    } catch {
      // `os.homedir()` throws when the system has no home folder for this user.
      return undefined;
    }
    return value && isAbsolute(value) ? value : undefined;
  };
  if (platform === "win32") {
    const name = kind === "config" ? "APPDATA" : "LOCALAPPDATA";
    const fromEnv = configured(name);
    if (fromEnv) return fromEnv;
    const profile = configured("USERPROFILE") ?? systemHome();
    return profile ? join(profile, "AppData", kind === "config" ? "Roaming" : "Local") : null;
  }
  if (platform === "darwin") {
    const home = configured("HOME") ?? systemHome();
    return home ? join(home, "Library", "Application Support") : null;
  }
  const xdg = configured(kind === "config" ? "XDG_CONFIG_HOME" : "XDG_STATE_HOME");
  if (xdg) return xdg;
  const home = configured("HOME") ?? systemHome();
  if (!home) return null;
  return kind === "config" ? join(home, ".config") : join(home, ".local", "state");
}
