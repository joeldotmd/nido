// The null device gives Bun an empty config. Bun exits with code 1 if the file
// named by --config doesn't exist.
export function ignoreFolderFlags(platform: NodeJS.Platform = process.platform): string[] {
  return ["--no-env-file", `--config=${platform === "win32" ? "nul" : "/dev/null"}`];
}
