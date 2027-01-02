import { createId } from "../utils/id.js";

type KilledUndo = {
  homePath: string;
  at: "copyFileExclusive" | "removeFile";
};

/**
 * Run the undo in a child process. As it moves the item back, kill the process after it
 * copies a file or removes one from the source. Return the stopped undo's ID.
 */
export async function killedUndo(
  nestRoot: string,
  changeId: string,
  { homePath, at }: KilledUndo,
): Promise<string> {
  const undo = JSON.stringify(import.meta.resolve("../content/undo/undo.js"));
  const filesystem = JSON.stringify(import.meta.resolve("../filesystem/filesystem.js"));
  const script = `
    const { undoChange } = await import(${undo});
    const { nodeFileSystem } = await import(${filesystem});
    const [nestRoot, homePath, changeId, id, at] = process.argv.slice(1);
    let moving = false;
    const run = nodeFileSystem[at];
    nodeFileSystem[at] = async (...args) => {
      const result = await run.apply(nodeFileSystem, args);
      if (moving) {
        process.kill(process.pid, "SIGKILL");
        await new Promise(() => {});
      }
      return result;
    };
    const onMove = () => { moving = true; };
    await undoChange(nestRoot, changeId, { authority: "local-cli", homePath, id, onMove });
  `;
  const id = createId();
  const args = [nestRoot, homePath, changeId, id, at];
  const child = Bun.spawn([process.execPath, "-e", script, ...args], { stderr: "inherit" });
  if ((await child.exited) === 0) throw new Error("The undo finished before it was killed.");
  return id;
}
