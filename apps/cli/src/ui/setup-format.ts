import { homedir } from "node:os";
import { isAbsolute, relative } from "node:path";
import { $ } from "bun";
import { secondary, success } from "./style.js";

export function formatDisplayPath(targetPath: string): string {
  const home = homedir();
  const relativeToHome = relative(home, targetPath);
  if (relativeToHome === "") return "~";
  if (!relativeToHome.startsWith("..") && !isAbsolute(relativeToHome)) {
    return "~/" + relativeToHome.replace(/\\/g, "/");
  }
  return targetPath;
}

/** Escape the path for a shell command, leaving `~` unquoted so it expands. */
export function formatShellPath(targetPath: string): string {
  const shown = formatDisplayPath(targetPath);
  return shown.startsWith("~/") ? `~/${$.escape(shown.slice(2))}` : $.escape(shown);
}

export function formatConfirmedOutput(text: string): string {
  const check = success("✅");
  const label = secondary(`Confirmed: ${text}`);
  return `  ${check} ${label}
  \n`;
}
