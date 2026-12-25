export type CliIconMode = "auto" | "unicode" | "ascii" | "none";
export type ResolvedCliIconMode = Exclude<CliIconMode, "auto">;

export type CliIcons = {
  page: string;
  project: string;
  directory: string;
  file: string;
  reference: string;
  symlink: string;
  invalidReference: string;
  unsupported: string;
  success: string;
  unchecked: string;
  warning: string;
  system: string;
  transfer: string;
};

// Keep source ASCII-only. The runtime still emits the intended Unicode symbols,
// but Windows/editor encoding cannot silently replace them with literal question marks.
const UNICODE_ICONS: CliIcons = {
  page: "\u{1F4C4}",
  project: "\u{1F4CA}",
  directory: "\u{1F4C1}",
  file: "\u{1F4CE}",
  reference: "\u{1F517}",
  symlink: "\u2197\uFE0F",
  invalidReference: "\u26A0\uFE0F",
  unsupported: "\u2753",
  success: "\u2705",
  unchecked: "\u25CB",
  warning: "\u26A0\uFE0F",
  system: "\u2699\uFE0F",
  transfer: "\u2192",
};

const ASCII_ICONS: CliIcons = {
  page: "[P]",
  project: "[PJ]",
  directory: "[D]",
  file: "[F]",
  reference: "[R]",
  symlink: "[L]",
  invalidReference: "[!]",
  unsupported: "[?]",
  success: "[OK]",
  unchecked: "[-]",
  warning: "[!]",
  system: "[SYS]",
  transfer: "->",
};

const NO_ICONS: CliIcons = {
  page: "",
  project: "",
  directory: "",
  file: "",
  reference: "",
  symlink: "",
  invalidReference: "",
  unsupported: "",
  success: "",
  unchecked: "",
  warning: "",
  system: "",
  transfer: "",
};

export function isCliIconMode(value: unknown): value is CliIconMode {
  return value === "auto" || value === "unicode" || value === "ascii" || value === "none";
}

export function detectUnicodeSupport(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const term = env.TERM;
  const termProgram = env.TERM_PROGRAM;

  if (platform !== "win32") {
    return term !== "linux";
  }

  return (
    Boolean(env.WT_SESSION) ||
    Boolean(env.TERMINUS_SUBLIME) ||
    env.ConEmuTask === "{cmd::Cmder}" ||
    termProgram === "Terminus-Sublime" ||
    termProgram === "vscode" ||
    term === "xterm-256color" ||
    term === "alacritty" ||
    term === "rxvt-unicode" ||
    term === "rxvt-unicode-256color" ||
    env.TERMINAL_EMULATOR === "JetBrains-JediTerm"
  );
}

export function resolveCliIconMode(
  mode: CliIconMode = "auto",
  unicodeSupported: boolean = detectUnicodeSupport(),
): ResolvedCliIconMode {
  if (mode !== "auto") return mode;
  return unicodeSupported ? "unicode" : "ascii";
}

export function getCliIcons(mode: CliIconMode = "auto", unicodeSupported?: boolean): CliIcons {
  const resolved = resolveCliIconMode(
    mode,
    unicodeSupported === undefined ? detectUnicodeSupport() : unicodeSupported,
  );
  if (resolved === "unicode") return UNICODE_ICONS;
  if (resolved === "ascii") return ASCII_ICONS;
  return NO_ICONS;
}

export function iconValue(icon: string, value: string): string {
  return icon ? `${icon} ${value}` : value;
}

/**
 * An icon as a row's first column. With `width`, an ASCII icon is padded to it, so `[P]` lines up
 * with `[PJ]`. Unicode icons aren't padded: how wide they show depends on the terminal.
 */
export function iconColumn(icon: string, width = 0): string {
  if (!icon) return "";
  const ascii = /^[\x20-\x7e]+$/.test(icon);
  return `${ascii ? icon.padEnd(width) : icon}  `;
}

/** The width `iconColumn` pads ASCII `icons` to: the widest of them. */
export function iconColumnWidth(icons: string[]): number {
  return icons.reduce((widest, icon) => Math.max(widest, icon.length), 0);
}
