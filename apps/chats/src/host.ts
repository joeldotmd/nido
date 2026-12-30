import { mkdir } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadRegisteredNests, receiveUpload, writeTranscript } from "@nido/core";
import type { EngineOptions } from "@nido/chats/server";

const maxNameBytes = 255;

/** Preserve the extension when shortening a name to fit the file system's byte limit. */
function fittedName(name: string): string {
  const ending = extname(name);
  const letters = Array.from(name.slice(0, name.length - ending.length));
  while (letters.length > 1 && Buffer.byteLength(letters.join("") + ending) > maxNameBytes) {
    letters.pop();
  }
  return letters.join("") + ending;
}

/** The port the engine runs on, built on Core for the Home at `homePath`. */
export function coreChatsHost(homePath: string, stateFolder: string): EngineOptions["host"] {
  const nestFolder = async (nestId: string) => {
    const nest = (await loadRegisteredNests(homePath)).find((each) => each.id === nestId);
    if (!nest) throw new Error(`No Nest has ID ${nestId}.`);
    return resolve(nest.rootPath);
  };
  /** The Nest root and the absolute path of `path` within it. */
  const inNest = async (nestId: string, path: string, what: string) => {
    const root = await nestFolder(nestId);
    const target = resolve(root, ...path.split("/"));
    const inside = relative(root, target);
    if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error(`Unable to write ${what} outside its Nest.`);
    }
    return { root, target: join(root, inside) };
  };
  return {
    stateFolder,
    nestFolder,
    async writeTranscript(nestId, path, text) {
      return writeTranscript((await inNest(nestId, path, "a transcript")).target, text);
    },
    async addFile(nestId, folder, name, bytes) {
      const { root, target } = await inNest(nestId, folder, "a file");
      await mkdir(target, { recursive: true });
      const file = { path: fittedName(name), content: bytes };
      const { items } = await receiveUpload(
        root,
        { folder, choices: {}, folders: [] },
        (async function* () {
          yield file;
        })(),
        { authority: "local-api", duplicateNames: "keep-both" },
      );
      const [saved] = items;
      if (!saved) throw new Error("Unable to save the file.");
      return saved.path;
    },
  };
}
