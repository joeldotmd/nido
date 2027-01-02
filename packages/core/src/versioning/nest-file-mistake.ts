/** Finds what's wrong in a `nest.json` that can't be used, so someone can fix it. */
import { join } from "node:path";
import { findNodeAtLocation, parseTree } from "jsonc-parser";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { findSyntaxError } from "../settings/settings-evaluate.js";
import { NestMetadataSchema } from "../setup/execution/metadata.js";
import { pauseForSettings } from "./save-pause.js";
import { parseVersionHistorySettings } from "./version-history-settings.js";

export type NestFileMistake = {
  line: number | null;
  /** Such as "missing comma". Null when it's unclear what's wrong. */
  problem: string | null;
};

export function findNestFileMistake(text: string): NestFileMistake {
  const syntax = findSyntaxError(text);
  if (syntax) return syntax;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { line: null, problem: null };
  }
  const metadata = NestMetadataSchema.safeParse(value);
  const path = metadata.success
    ? historyMistake(metadata.data.versionHistory)
    : (metadata.error.issues[0]?.path.map(String) ?? []);
  const name = path?.at(-1);
  if (!path || name === undefined) return { line: null, problem: null };
  const root = parseTree(text);
  const node = root && findNodeAtLocation(root, path);
  if (!node) return { line: null, problem: `\`${name}\` is missing` };
  return {
    line: text.slice(0, node.offset).split("\n").length,
    problem: `\`${name}\` has a value that can't be used`,
  };
}

/** Only the mistakes that stop saving. */
function historyMistake(versionHistory: unknown): string[] | null {
  const { warnings } = parseVersionHistorySettings(versionHistory);
  const warning = warnings.find((entry) => pauseForSettings([entry]) !== null);
  if (!warning) return null;
  return warning.key === "versionHistory" ? [warning.key] : ["versionHistory", warning.key];
}

/** Null when this account can't read the file. */
export async function readNestFileMistake(nestRoot: string): Promise<NestFileMistake | null> {
  try {
    return findNestFileMistake(await nodeFileSystem.readText(join(nestRoot, ".nido", "nest.json")));
  } catch {
    return null;
  }
}
