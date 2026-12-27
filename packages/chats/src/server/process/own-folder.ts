import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * The command must run Bun. Bun can run code from its start folder before the adapter
 * can ask for permission, so give it a private folder outside the chat's folder.
 */
export async function inOwnFolder<Command extends { args: readonly string[] }>(
  folder: string,
  command: Command,
): Promise<Command & { cwd: string }> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const config = path.join(folder, "bunfig.toml");
  await writeFile(config, "");
  return {
    ...command,
    args: ["--no-env-file", `--config=${config}`, ...command.args],
    cwd: folder,
  };
}
