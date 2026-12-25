import path from "node:path";
import type { AgentStep } from "../acp/driver";
import { isAgentConfigPath } from "./agent-config";
import { isInside, realPath } from "./paths";
import { isSensitivePath } from "./sensitive-files";

// The first permission rule: an edit inside the chat's working folder that touches
// no sensitive file and no agent's own settings is answered "allow once" by the engine, with no
// card and no record line. The full rules grow from it.

/**
 * Whether `step` edits files and every file it names is inside `folder`, isn't sensitive and doesn't
 * set up an agent, the editor or the shell (`agent-config.ts`). The files are the step's locations
 * and the targets in its input, since the locations are only what the agent shows; an input with
 * no target this can read asks. Links are followed first, so a link
 * in the folder to a file elsewhere doesn't count, and neither does a link with a sensitive name. A
 * file that doesn't exist yet counts when its folder is inside.
 */
export async function editsOnlyInside(step: AgentStep, folder: string): Promise<boolean> {
  if (step.kind !== "edit" || step.locations.length === 0) return false;
  const targets = inputTargets(step.rawInput);
  if (targets.length === 0) return false;
  const files = [
    ...step.locations.map((location) => location.path),
    // The agent works in the chat's folder, so a relative target is from there. It isn't
    // normalized, so `realPath` still refuses a `..` in it.
    ...targets.map((target) =>
      path.isAbsolute(target) ? target : `${folder}${path.sep}${target}`,
    ),
  ];
  try {
    const real = await realPath(folder);
    for (const file of files) {
      if (asks(file)) return false;
      const target = await realPath(file);
      if (!isInside(real, target) || asks(target)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Whether an edit of `file` always goes to the user: a sensitive file, or an agent's own settings. */
const asks = (file: string) => isSensitivePath(file) || isAgentConfigPath(file);

/** Keys an edit tool's input names its file with: Claude Code's Edit, MultiEdit, Write and NotebookEdit. */
const fileKeys = ["file_path", "notebook_path", "path"];

/**
 * The files an edit's input says it writes: a file key's value, and the keys of a patch's
 * `changes`. Empty when the input names none this can read.
 */
function inputTargets(input: unknown): string[] {
  if (typeof input !== "object" || input === null) return [];
  const targets: string[] = [];
  for (const key of fileKeys) {
    const value: unknown = Reflect.get(input, key);
    if (typeof value === "string" && value !== "") targets.push(value);
  }
  const changes: unknown = Reflect.get(input, "changes");
  if (typeof changes === "object" && changes !== null) targets.push(...Object.keys(changes));
  return targets;
}
