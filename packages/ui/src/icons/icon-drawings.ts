// Loads the drawings of chosen icons Nido doesn't bundle from the icon data files, once per icon
// for the page's lifetime. An old name (Lucide `Home`) draws its main icon (`House`). `base` is the
// data files' folder, ending in "/".
import type { IconLibraryId, IconRoleSource } from "@nido/core/icon-roles";
import { useEffect, useSyncExternalStore } from "react";
import { isRecord } from "../is-record";
import { isIconFile, type IconDrawing } from "./icon-data-types";
import { useUiIconChoices } from "./UiIconProvider";

type DrawingState =
  { status: "loading" } | { status: "ready"; drawing: IconDrawing } | { status: "failed" };

// Icon names are package export or file names; anything else never becomes part of a URL.
const SAFE_NAME = /^[A-Za-z0-9-]+$/;
const FETCH_TIMEOUT_MS = 5_000;

const states = new Map<string, DrawingState>();
const pending = new Map<string, Promise<void>>();
const oldNameMaps = new Map<string, Promise<Record<string, string>>>();
const listeners = new Set<() => void>();

const keyOf = (base: string, source: IconRoleSource) => `${base}${source.library}/${source.name}`;

function setState(key: string, state: DrawingState) {
  states.set(key, state);
  for (const listener of listeners) listener();
}

/** One generated icon data file, parsed, or undefined when it's missing or isn't JSON. */
export async function fetchIconData(
  base: string,
  path: string,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<unknown> {
  // `Accept` keeps a single-page-app fallback from answering a missing file with index.html.
  const response = await fetch(`${base}${path}`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) return undefined;
  return response.json().catch(() => undefined);
}

async function fetchDrawing(
  base: string,
  library: IconLibraryId,
  name: string,
): Promise<IconDrawing | undefined> {
  const file = await fetchIconData(base, `${library}/icons/${name}.json`);
  return isIconFile(file, library) ? file.drawing : undefined;
}

function oldNames(base: string, library: IconLibraryId): Promise<Record<string, string>> {
  const key = `${base}${library}`;
  let names = oldNameMaps.get(key);
  if (!names) {
    names = fetchIconData(base, `${library}/old-names.json`).then(
      (map) =>
        isRecord(map)
          ? Object.fromEntries(
              Object.entries(map).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
              ),
            )
          : {},
      () => ({}),
    );
    oldNameMaps.set(key, names);
  }
  return names;
}

async function resolveDrawing(
  base: string,
  source: IconRoleSource,
): Promise<IconDrawing | undefined> {
  const drawing = await fetchDrawing(base, source.library, source.name).catch(() => undefined);
  if (drawing) return drawing;
  // Not a main name: per-icon files exist only for main names, so look the old name up.
  const mainName = (await oldNames(base, source.library))[source.name];
  if (typeof mainName !== "string" || !SAFE_NAME.test(mainName)) return undefined;
  return fetchDrawing(base, source.library, mainName).catch(() => undefined);
}

/** Starts loading a source's drawing unless it's loaded or loading. Never rejects. */
export function loadIconDrawing(base: string, source: IconRoleSource): Promise<void> {
  const key = keyOf(base, source);
  const existing = pending.get(key);
  if (existing) return existing;
  if (!SAFE_NAME.test(source.name)) {
    setState(key, { status: "failed" });
    return Promise.resolve();
  }
  setState(key, { status: "loading" });
  const load = resolveDrawing(base, source).then((drawing) =>
    setState(key, drawing ? { status: "ready", drawing } : { status: "failed" }),
  );
  pending.set(key, load);
  return load;
}

/** Settles when every source has loaded or failed. */
export async function loadIconDrawings(
  base: string,
  sources: readonly IconRoleSource[],
): Promise<void> {
  await Promise.all(sources.map((source) => loadIconDrawing(base, source)));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The source's drawing once it has loaded from the provider's `dataBase`; `undefined` while
 * loading, after failing, for none, or with no `dataBase`.
 */
export function useIconDrawing(source: IconRoleSource | undefined): IconDrawing | undefined {
  const { dataBase } = useUiIconChoices();
  const key = source && dataBase !== undefined ? keyOf(dataBase, source) : undefined;
  const state = useSyncExternalStore(subscribe, () => (key ? states.get(key) : undefined));
  useEffect(() => {
    if (source && dataBase !== undefined) void loadIconDrawing(dataBase, source);
    // `key` names the base and source; the source object changes on every settings snapshot.
  }, [key]);
  return state?.status === "ready" ? state.drawing : undefined;
}

function isSettled(base: string, source: IconRoleSource) {
  const status = states.get(keyOf(base, source))?.status;
  return status === "ready" || status === "failed";
}

/** Whether every source's drawing from `base` has loaded or failed; re-renders as they settle. */
export function useIconDrawingsSettled(base: string, sources: readonly IconRoleSource[]): boolean {
  return useSyncExternalStore(subscribe, () => sources.every((source) => isSettled(base, source)));
}

/** Forgets every loaded drawing. Tests only. */
export function resetIconDrawingsForTests() {
  states.clear();
  pending.clear();
  oldNameMaps.clear();
}
