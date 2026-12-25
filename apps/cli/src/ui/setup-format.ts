import { homedir } from "node:os";
import { isAbsolute, relative } from "node:path";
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

export function formatConfirmedOutput(text: string): string {
  const check = success("✅");
  const label = secondary(`Confirmed: ${text}`);
  return `  ${check} ${label}
  \n`;
}
