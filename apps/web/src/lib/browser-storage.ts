/**
 * Local storage spans windows. Session storage stays with a window through reloads and browser
 * restoration.
 */
export type StorageArea = "localStorage" | "sessionStorage";

/**
 * Reading can throw (blocked storage, private windows) and a stored value may come from an older
 * version, so one that can't be read or doesn't pass `guard` counts as absent.
 */
export function readStored<T>(
  key: string,
  guard: (value: unknown) => value is T,
  area: StorageArea = "localStorage",
): T | undefined {
  try {
    const stored = window[area].getItem(key);
    if (stored === null) return undefined;
    const value: unknown = JSON.parse(stored);
    return guard(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Remembers `value`; when the browser refuses, it's only kept until the page closes. */
export function writeStored(key: string, value: unknown, area: StorageArea = "localStorage"): void {
  try {
    window[area].setItem(key, JSON.stringify(value));
  } catch {
    // Nothing to do: the choice still applies on this page.
  }
}

/** Try to remove the stored value without throwing if the browser blocks access. */
export function removeStored(key: string, area: StorageArea = "localStorage"): void {
  try {
    window[area].removeItem(key);
  } catch {
    // A previously saved value may still be there when access returns.
  }
}

export const isString = (value: unknown): value is string => typeof value === "string";

export const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");
