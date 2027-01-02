// The null device gives Bun empty configs for both bunfig.toml and tsconfig.json
// or jsconfig.json. Bun exits with code 1 if the file named by --config doesn't exist.
export function ignoreFolderFlags(platform: NodeJS.Platform = process.platform): string[] {
  const empty = platform === "win32" ? "nul" : "/dev/null";
  return ["--no-env-file", `--config=${empty}`, `--tsconfig-override=${empty}`];
}
