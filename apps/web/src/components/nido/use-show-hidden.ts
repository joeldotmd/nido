import { useCallback, useEffect, useSyncExternalStore } from "react";
import { readStored, writeStored } from "@/lib/browser-storage";
import { isRecord } from "@nido/ui";

const STORAGE_KEY = "nido.showHidden";
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
const listeners = new Set<() => void>();

// This browser's choice, not a setting: it's never sent to the API. Other tabs see it through the
// `storage` event, which only fires in the tabs that didn't write.
let current = readStored(STORAGE_KEY, isBoolean) ?? false;

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    current = readStored(STORAGE_KEY, isBoolean) ?? false;
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function setShowHidden(showHidden: boolean) {
  current = showHidden;
  writeStored(STORAGE_KEY, showHidden);
  for (const listener of listeners) listener();
}

/** Stories call this after clearing storage to refresh the cached choice and notify listeners. */
export function resetShowHiddenForTests() {
  current = readStored(STORAGE_KEY, isBoolean) ?? false;
  for (const listener of listeners) listener();
}

/** The peek as this browser has it now, for reads started outside React. */
export function showsHidden(): boolean {
  return current;
}

/**
 * The "Show hidden files" peek: whether listings, Projects, Pages and search include hidden items.
 * Off by default, remembered by this browser and shared by its tabs.
 */
export function useShowHidden(): [
  showHidden: boolean,
  setShowHidden: (showHidden: boolean) => void,
] {
  const showHidden = useSyncExternalStore(subscribe, () => current);
  return [showHidden, useCallback(setShowHidden, [])];
}

/** Whether this browser runs on macOS, where the shortcut and its hint differ. */
export function isMacPlatform(): boolean {
  return /^mac/i.test(userAgentDataPlatform() ?? navigator.platform);
}

/** `navigator.userAgentData.platform`, which only some browsers have and TypeScript doesn't type. */
function userAgentDataPlatform(): string | undefined {
  if (!("userAgentData" in navigator)) return undefined;
  const data = navigator.userAgentData;
  if (!isRecord(data) || typeof data.platform !== "string") return undefined;
  return data.platform;
}

/** ⌘⇧. on macOS and Ctrl+H elsewhere. */
export function isShowHiddenShortcut(event: KeyboardEvent, mac: boolean): boolean {
  if (event.altKey) return false;
  return mac
    ? event.metaKey && event.shiftKey && !event.ctrlKey && event.code === "Period"
    : event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === "h";
}

/** The shortcut's hint for menus. */
export const showHiddenShortcutHint = () => (isMacPlatform() ? "⌘⇧." : "Ctrl+H");

/** Typing goes to text fields and the Monaco editor, so plain keys don't apply there. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.matches("input, textarea, select") ||
    target.closest(".monaco-editor") !== null
  );
}

/** Turns the peek on or off with the shortcut, anywhere on the page but while typing. */
export function useShowHiddenShortcut(): void {
  useEffect(() => {
    const mac = isMacPlatform();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShowHiddenShortcut(event, mac) || isTyping(event.target)) return;
      event.preventDefault();
      setShowHidden(!current);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
