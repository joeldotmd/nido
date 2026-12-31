import { useEffect, useRef, useState } from "react";
import { isRecord } from "@nido/ui";
import { useAppWindow } from "./app-window";
import { isMacPlatform } from "./use-show-hidden";

/**
 * A shortcut's modifier key: `primary` is Ctrl, or ⌘ on macOS; `control` is Ctrl on every system;
 * `alt` is Option on macOS.
 */
type Modifier = "primary" | "control" | "alt" | "shift";

/**
 * A key that runs a command: a physical key (`KeyboardEvent.code`) and the modifiers pressed with
 * it. `appWindow` keys work only in an app window (`useAppWindow()`), since a browser tab keeps
 * them for itself. A key with a `system` works only on macOS (`mac`) or only elsewhere (`other`).
 * With `passes`, the browser handles the key if the command returns false. A key with a `letter` is
 * the one that types it, wherever the layout puts it; `code` stands in on layouts without Latin
 * letters.
 */
type Shortcut = {
  code: string;
  letter?: string;
  modifiers: readonly Modifier[];
  appWindow?: true;
  system?: "mac" | "other";
  passes?: true;
};

/**
 * The shortcuts that run a command, keyed by the command's ID, so the Keyboard shortcuts section
 * can list and change them once it exists. Each names a physical key, so it stays on the same key
 * whatever the keyboard layout (except one with a `letter`), and the modifiers pressed with it,
 * exactly: no other modifier may be down. AltGr, which Windows reports as Ctrl+Alt, never matches
 * Alt (`pressesShortcut`), so the characters it types always come through. A command can have
 * several keys; an app window's keys come on top of the others, which keep working there.
 */
export const COMMAND_SHORTCUTS = {
  // Undo and redo the window's latest change to files (`undo/undo-keys.ts`). They follow the letter
  // because German keyboards swap Z and Y. Keep them before `tabs.close`: on a French keyboard, Z
  // is on the W key, and Ctrl+Z would close the tab in an app window.
  "changes.undo": [{ code: "KeyZ", letter: "z", modifiers: ["primary"], passes: true }],
  "changes.redo": [
    { code: "KeyZ", letter: "z", modifiers: ["primary", "shift"], passes: true },
    { code: "KeyY", letter: "y", modifiers: ["primary"], system: "other", passes: true },
  ],
  "layout.toggleMaximize": [{ code: "Backslash", modifiers: ["primary"] }],
  "tabs.close": [
    { code: "KeyW", modifiers: ["alt"] },
    { code: "KeyW", modifiers: ["primary"], appWindow: true },
  ],
  "tabs.reopen": [
    { code: "KeyT", modifiers: ["alt", "shift"] },
    { code: "KeyT", modifiers: ["primary", "shift"], appWindow: true },
  ],
  // ⌘+Tab is the Mac's own, so it's Control+Tab there too.
  "tabs.next": [
    { code: "Period", modifiers: ["alt"] },
    { code: "Tab", modifiers: ["control"], appWindow: true },
  ],
  "tabs.previous": [
    { code: "Comma", modifiers: ["alt"] },
    { code: "Tab", modifiers: ["control", "shift"], appWindow: true },
  ],
  // Opens a focused tab's menu under it (`AppTabs`), as a right-click does. A Mac never turns the
  // Menu key or Shift+F10 into a right-click, and its F10 needs Fn, so it has Control+Return too,
  // the keyboard twin of its Control-click.
  "tabs.menu": [
    { code: "Enter", modifiers: ["control"], system: "mac" },
    { code: "F10", modifiers: ["shift"] },
    { code: "ContextMenu", modifiers: [] },
  ],
  // A focused item's keys (`useItemTrashKeys()`). A Mac keyboard's ⌫ is Backspace.
  "items.moveToTrash": [
    { code: "Delete", modifiers: [], system: "other" },
    { code: "Backspace", modifiers: ["primary"], system: "mac" },
  ],
  "items.delete": [
    { code: "Delete", modifiers: ["shift"], system: "other" },
    { code: "Backspace", modifiers: ["alt", "primary"], system: "mac" },
  ],
  // A Page's formatting and block keys, while the focus is in it (`page/page-keys.ts`).
  "page.bold": [{ code: "KeyB", modifiers: ["primary"] }],
  "page.italic": [{ code: "KeyI", modifiers: ["primary"] }],
  "page.underline": [{ code: "KeyU", modifiers: ["primary"] }],
  "page.strike": [{ code: "KeyS", modifiers: ["primary", "shift"] }],
  "page.code": [{ code: "KeyE", modifiers: ["primary"] }],
  "page.text": [{ code: "Digit0", modifiers: ["primary", "alt"] }],
  "page.heading1": [{ code: "Digit1", modifiers: ["primary", "alt"] }],
  "page.heading2": [{ code: "Digit2", modifiers: ["primary", "alt"] }],
  "page.heading3": [{ code: "Digit3", modifiers: ["primary", "alt"] }],
  "page.heading4": [{ code: "Digit4", modifiers: ["primary", "alt"] }],
  "page.heading5": [{ code: "Digit5", modifiers: ["primary", "alt"] }],
  "page.heading6": [{ code: "Digit6", modifiers: ["primary", "alt"] }],
  "page.numberedList": [{ code: "Digit7", modifiers: ["primary", "shift"] }],
  "page.bulletedList": [{ code: "Digit8", modifiers: ["primary", "shift"] }],
  "page.toDo": [{ code: "Digit9", modifiers: ["primary", "shift"] }],
  "page.quote": [{ code: "Period", modifiers: ["primary", "shift"] }],
  "page.codeBlock": [{ code: "KeyC", modifiers: ["primary", "alt"] }],
  // Opens the Link box on the selection (`page/LinkBox.tsx`).
  "page.link": [{ code: "KeyK", modifiers: ["primary"] }],
  // Move or duplicate the current block or selected blocks (`page/block-actions.ts`).
  "page.moveUp": [{ code: "ArrowUp", modifiers: ["alt", "shift"] }],
  "page.moveDown": [{ code: "ArrowDown", modifiers: ["alt", "shift"] }],
  "page.duplicate": [{ code: "KeyD", modifiers: ["primary"] }],
  // Opens a new chat from anywhere in Nido (`NewChatShortcut`); a browser tab keeps Ctrl+N for a
  // new window, so only an app window has it.
  "chats.new": [{ code: "KeyN", modifiers: ["primary"], appWindow: true }],
  // Stops the reply in the chat that shows, wherever the focus is (`ChatPage.tsx`).
  "chats.stop": [{ code: "Period", modifiers: ["primary"] }],
  // Only the message field handles this shortcut. See `chats/use-next-mode.ts`.
  "chats.nextMode": [{ code: "Tab", modifiers: ["shift"], passes: true }],
  // Saves an open Page now, wherever the focus is (`PageMode.tsx`).
  "page.save": [{ code: "KeyS", modifiers: ["primary"] }],
  // Let the browser handle Ctrl/Cmd+F when the chosen panel has no searchable view.
  // On macOS, leave Option+Z to text fields because some layouts use it to type a letter.
  "source.search": [{ code: "KeyF", modifiers: ["primary"], passes: true }],
  "source.wrapLines": [{ code: "KeyZ", modifiers: ["alt"], passes: true }],
} as const satisfies Record<string, readonly Shortcut[]>;

export type ShortcutCommand = keyof typeof COMMAND_SHORTCUTS;

const SHORTCUT_COMMANDS = Object.keys(COMMAND_SHORTCUTS).filter(
  (command): command is ShortcutCommand => command in COMMAND_SHORTCUTS,
);

const usesModifier = (shortcut: Shortcut, modifier: Modifier) =>
  shortcut.modifiers.some((used) => used === modifier);

/** The keys `command` has on this system, macOS when `mac`. */
const systemKeys = (command: ShortcutCommand, mac: boolean): readonly Shortcut[] =>
  COMMAND_SHORTCUTS[command].filter(
    (shortcut: Shortcut) => shortcut.system === undefined || (shortcut.system === "mac") === mac,
  );

/**
 * The keys `command` takes here: on this system, and in an app window all of them, elsewhere
 * those a tab has.
 */
const commandKeys = (command: ShortcutCommand, mac: boolean, appWindow: boolean) =>
  systemKeys(command, mac).filter((shortcut) => appWindow || !shortcut.appWindow);

/**
 * The key `command`'s hints show on this system: in an app window its app window key, the one
 * people expect there, else its first.
 */
export function shownShortcut(
  command: ShortcutCommand,
  mac: boolean,
  appWindow: boolean,
): Shortcut {
  const keys = systemKeys(command, mac);
  return (appWindow ? keys.find((shortcut) => shortcut.appWindow) : undefined) ?? keys[0]!;
}

/**
 * The keys Preview's viewers answer while their area has focus, keyed by the command's ID for the
 * Keyboard shortcuts section, as physical keys (`KeyboardEvent.code`) pressed without Ctrl, ⌘ or
 * Alt, so the browser keeps Ctrl/⌘ with + − 0 for its own page zoom. Shift with an arrow pans
 * further. `hint` is the key's label in tooltips.
 */
export const VIEWER_SHORTCUTS = {
  "preview.zoomIn": { codes: ["Equal", "NumpadAdd"], hint: "+" },
  "preview.zoomOut": { codes: ["Minus", "NumpadSubtract"], hint: "−" },
  "preview.actualSize": { codes: ["Digit0", "Numpad0"], hint: "0" },
  "preview.fit": { codes: ["Digit1", "Numpad1", "KeyF"], hint: "F" },
  "preview.panLeft": { codes: ["ArrowLeft"], hint: "←" },
  "preview.panRight": { codes: ["ArrowRight"], hint: "→" },
  "preview.panUp": { codes: ["ArrowUp"], hint: "↑" },
  "preview.panDown": { codes: ["ArrowDown"], hint: "↓" },
} as const satisfies Record<string, { codes: readonly string[]; hint: string }>;

export type ViewerCommand = keyof typeof VIEWER_SHORTCUTS;

const VIEWER_COMMANDS = Object.keys(VIEWER_SHORTCUTS).filter(
  (command): command is ViewerCommand => command in VIEWER_SHORTCUTS,
);

/** The viewer command `event` presses, or null: any key with Ctrl, ⌘ or Alt is the browser's. */
export function viewerCommand(event: KeyboardEvent): ViewerCommand | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  return (
    VIEWER_COMMANDS.find((command) =>
      VIEWER_SHORTCUTS[command].codes.some((code) => code === event.code),
    ) ?? null
  );
}

/**
 * The keys a video or audio file answers while Preview's area has focus, before the viewer's own:
 * ← and → skip instead of panning, and F is full screen instead of Fit. Physical keys
 * (`KeyboardEvent.code`) pressed without Ctrl, ⌘ or Alt, as for `VIEWER_SHORTCUTS`; 1 to 9 jump
 * to 10% to 90% of the file, and 0 to its start (`mediaCommand`).
 */
export const MEDIA_SHORTCUTS = {
  "media.playPause": { codes: ["KeyK", "Space"], hint: "K" },
  "media.back": { codes: ["ArrowLeft"], hint: "←" },
  "media.forward": { codes: ["ArrowRight"], hint: "→" },
  "media.mute": { codes: ["KeyM"], hint: "M" },
  "media.captions": { codes: ["KeyC"], hint: "C" },
  "media.fullScreen": { codes: ["KeyF"], hint: "F" },
} as const satisfies Record<string, { codes: readonly string[]; hint: string }>;

export type MediaCommand = keyof typeof MEDIA_SHORTCUTS;

const MEDIA_COMMANDS = Object.keys(MEDIA_SHORTCUTS).filter(
  (command): command is MediaCommand => command in MEDIA_SHORTCUTS,
);

/**
 * The media command `event` presses; for a digit, the share of the file to jump to, 0 for 0 to
 * 0.9 for 9. Null for any other key, and any key with Ctrl, ⌘ or Alt.
 */
export function mediaCommand(event: KeyboardEvent): MediaCommand | { jumpTo: number } | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
  if (digit !== undefined) return { jumpTo: Number(digit) / 10 };
  return (
    MEDIA_COMMANDS.find((command) =>
      MEDIA_SHORTCUTS[command].codes.some((code) => code === event.code),
    ) ?? null
  );
}

// The keys' labels on a US keyboard, shown where the browser can't read the keyboard layout.
const US_KEY_LABELS: Record<string, string> = {
  Backslash: "\\",
  Period: ".",
  Comma: ",",
  Tab: "Tab",
};
const usKeyLabel = (code: string) =>
  US_KEY_LABELS[code] ?? /^(?:Key|Digit)([A-Z0-9])$/.exec(code)?.[1] ?? code;

// Keys whose hint is the symbol printed on them, where `aria-keyshortcuts` still names them.
const KEY_SYMBOLS: Record<string, string> = { Backspace: "⌫" };
const hintKeyLabel = (code: string) => KEY_SYMBOLS[code] ?? usKeyLabel(code);

/**
 * Whether the right Alt key is held, which is AltGr on keyboards that have one. Windows reports
 * AltGr as Ctrl+Alt, so a Ctrl+Alt shortcut stands back while it's held and AltGr's characters come
 * through. The key itself tells: some browsers say AltGraph is down for any Ctrl+Alt on Windows,
 * and for Option on a Mac, where there's no AltGr.
 */
let rightAltDown = false;
if (typeof window !== "undefined") {
  const track = (event: KeyboardEvent) => {
    if (event.code === "AltRight") rightAltDown = event.type === "keydown";
  };
  window.addEventListener("keydown", track, true);
  window.addEventListener("keyup", track, true);
  window.addEventListener("blur", () => {
    rightAltDown = false;
  });
}

/** Whether `event` is `shortcut`'s key. A layout without Latin letters types another character. */
const isKeyOf = ({ key, code }: KeyboardEvent, shortcut: Shortcut) =>
  shortcut.letter !== undefined && /^[!-~]$/.test(key)
    ? key.toLowerCase() === shortcut.letter
    : code === shortcut.code;

/**
 * Whether `event` presses `shortcut`: its key with its modifiers and no others. Off a Mac, a
 * Ctrl+Alt key pressed with the right Alt key is AltGr, and none.
 */
function pressesShortcut(event: KeyboardEvent, shortcut: Shortcut, mac: boolean): boolean {
  const ctrl = usesModifier(shortcut, "control") || (!mac && usesModifier(shortcut, "primary"));
  const meta = mac && usesModifier(shortcut, "primary");
  return (
    isKeyOf(event, shortcut) &&
    event.ctrlKey === ctrl &&
    event.metaKey === meta &&
    event.altKey === usesModifier(shortcut, "alt") &&
    event.shiftKey === usesModifier(shortcut, "shift") &&
    !(ctrl && event.altKey && rightAltDown && !mac)
  );
}

/** The key of `command` that `event` presses, of those it takes here (`commandKeys`). */
function pressedShortcut(
  event: KeyboardEvent,
  command: ShortcutCommand,
  mac: boolean,
  appWindow: boolean,
): Shortcut | undefined {
  return commandKeys(command, mac, appWindow).find((shortcut) =>
    pressesShortcut(event, shortcut, mac),
  );
}

/** Whether `event` is one of `command`'s shortcuts here. */
export function isCommandShortcut(
  event: KeyboardEvent,
  command: ShortcutCommand,
  mac: boolean,
  appWindow: boolean,
): boolean {
  return pressedShortcut(event, command, mac, appWindow) !== undefined;
}

// The modifiers `shortcut` uses, as `labels` names them, in `labels`' order.
const modifierLabels = (shortcut: Shortcut, labels: [Modifier, string][]) =>
  labels.filter(([modifier]) => usesModifier(shortcut, modifier)).map(([, label]) => label);

/**
 * `shortcut`'s hint, with `key` the label of its key: symbols in macOS's order (⌥⇧T, ⌘\), else
 * names joined with + (Alt+Shift+T, Ctrl+\).
 */
export function shortcutHint(shortcut: Shortcut, key: string, mac: boolean): string {
  if (mac) {
    const symbols = [
      ["control", "⌃"],
      ["alt", "⌥"],
      ["shift", "⇧"],
      ["primary", "⌘"],
    ] satisfies [Modifier, string][];
    return [...modifierLabels(shortcut, symbols), key].join("");
  }
  const names = [
    ["primary", "Ctrl"],
    ["control", "Ctrl"],
    ["alt", "Alt"],
    ["shift", "Shift"],
  ] satisfies [Modifier, string][];
  return [...modifierLabels(shortcut, names), key].join("+");
}

/**
 * The key `command`'s hint shows, for `aria-keyshortcuts`, which names a key by its US label, ⌘
 * Meta and Option Alt.
 */
export function ariaShortcut(command: ShortcutCommand, mac: boolean, appWindow: boolean): string {
  const shortcut = shownShortcut(command, mac, appWindow);
  const names = [
    ["primary", mac ? "Meta" : "Control"],
    ["control", "Control"],
    ["alt", "Alt"],
    ["shift", "Shift"],
  ] satisfies [Modifier, string][];
  return [...modifierLabels(shortcut, names), usKeyLabel(shortcut.code)].join("+");
}

/**
 * The label on the key at `code` in this keyboard's layout, such as "#" for Backslash on a UK
 * keyboard, or null where the browser can't tell. Only some browsers have
 * `navigator.keyboard.getLayoutMap()`, on localhost or HTTPS, and TypeScript doesn't type it.
 */
async function layoutKeyLabel(code: string): Promise<string | null> {
  if (!("keyboard" in navigator)) return null;
  const keyboard: unknown = navigator.keyboard;
  if (!isRecord(keyboard) || typeof keyboard.getLayoutMap !== "function") return null;
  try {
    const layout: unknown = await Reflect.apply(keyboard.getLayoutMap, keyboard, []);
    if (!isRecord(layout) || typeof layout.get !== "function") return null;
    const label: unknown = Reflect.apply(layout.get, layout, [code]);
    return typeof label === "string" && label !== "" ? label.toUpperCase() : null;
  } catch {
    // A page in a frame, or without permission, is refused; the US label stands in.
    return null;
  }
}

/**
 * `command`'s shortcut as this keyboard shows it, for tooltips and menus: in an app window, its
 * app window key.
 */
export function useShortcutHint(command: ShortcutCommand): string {
  const mac = isMacPlatform();
  const shortcut = shownShortcut(command, mac, useAppWindow());
  const { code } = shortcut;
  const [label, setLabel] = useState<{ code: string; key: string } | null>(null);
  useEffect(() => {
    let current = true;
    void layoutKeyLabel(code).then((key) => {
      if (current && key) setLabel({ code, key });
    });
    return () => {
      current = false;
    };
  }, [code]);
  const key = label?.code === code ? label.key : hintKeyLabel(code);
  return shortcutHint(shortcut, key, mac);
}

// When nothing in an open dialog has focus, the browser can send key events to
// document.body. Keep shortcuts from running in the app behind the dialog.
export const inDialog = (target: EventTarget | null) =>
  document.querySelector("dialog[open]") !== null ||
  (target instanceof Element &&
    target.closest('dialog, [role="dialog"], [role="alertdialog"]') !== null);

/**
 * Whether `target` is in a toast with no dialog open. A toast has the role of a dialog, but the app
 * behind it stays in use.
 */
const inToast = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest('[data-slot="toast"]') !== null &&
  document.querySelector(
    'dialog[open], [role="dialog"]:not([data-slot="toast"]), [role="alertdialog"]',
  ) === null;

/**
 * A command a shortcut runs, given the key pressed. It returns false when it had nothing to do,
 * so the browser can handle `appWindow` and `passes` keys. For example, Ctrl+W closes the app
 * window when no tabs are open.
 */
type ShortcutRun = (event: KeyboardEvent) => boolean | void;

/**
 * Runs each of `commands` on its shortcut, anywhere on the page, also while typing, and cancels
 * the key, so Option+W types nothing on a Mac. Holding the key runs it once. Nothing runs while a
 * dialog is open, and an app window's keys are still cancelled then, so Ctrl+W doesn't close the
 * window by surprise. Keys pressed inside a frame, such as an HTML file's, never reach the page.
 */
export function useCommandShortcuts(commands: Partial<Record<ShortcutCommand, ShortcutRun>>): void {
  const appWindow = useAppWindow();
  const latest = useRef({ commands, appWindow });
  useEffect(() => {
    latest.current = { commands, appWindow };
  });
  useEffect(() => {
    const mac = isMacPlatform();
    // Let the browser handle repeats if it handled the first press of a `passes` key.
    let passed = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const { commands, appWindow } = latest.current;
      for (const command of SHORTCUT_COMMANDS) {
        const run = commands[command];
        const shortcut = run && pressedShortcut(event, command, mac, appWindow);
        if (!shortcut) continue;
        if (inDialog(event.target) && !inToast(event.target)) {
          if (shortcut.appWindow) event.preventDefault();
        } else if (event.repeat) {
          if (!passed) event.preventDefault();
        } else {
          const done = run(event) !== false;
          passed = !done && shortcut.passes === true;
          if (done || !(shortcut.appWindow || shortcut.passes)) event.preventDefault();
        }
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
