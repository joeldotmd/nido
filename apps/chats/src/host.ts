import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadRegisteredNests, writeTranscript } from "@nido/core";
import type { EngineOptions } from "@nido/chats/server";

/** The port the engine runs on, built on Core for the Home at `homePath`. */
export function coreChatsHost(homePath: string, stateFolder: string): EngineOptions["host"] {
  const nestFolder = async (nestId: string) => {
    const nest = (await loadRegisteredNests(homePath)).find((each) => each.id === nestId);
    if (!nest) throw new Error(`No Nest has ID ${nestId}.`);
    return resolve(nest.rootPath);
  };
  return {
    stateFolder,
    nestFolder,
    async writeTranscript(nestId, path, text) {
      const root = await nestFolder(nestId);
      const target = resolve(root, ...path.split("/"));
      const inside = relative(root, target);
      if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
        throw new Error("Unable to write a transcript outside its Nest.");
      }
      return writeTranscript(join(root, inside), text);
    },
  };
}
