import { homedir } from "node:os";
import path from "node:path";
import type { ChatsHost } from "../host";

/**
 * Where a chat's transcript goes in its Nest, from the Nest's top folder:
 * `sources/conversations/nido-chats/<year>/<conversation-id>/transcript.md`, where the year is
 * the UTC year the chat started.
 */
export function transcriptPath(conversationId: string, createdAt: string): string {
  const year = new Date(createdAt).getUTCFullYear();
  if (!Number.isInteger(year)) throw new Error(`"${createdAt}" isn't a time.`);
  return path.posix.join(
    "sources",
    "conversations",
    "nido-chats",
    String(year),
    conversationId,
    "transcript.md",
  );
}

/**
 * The transcript's `folder:` for the chat's working folder: the item address of a folder inside a
 * Nest, else the path with `~` for the home folder. The full path of the home folder never goes
 * into the Nest, which can be pushed to a shared repository.
 */
export async function transcriptFolder(
  host: Pick<ChatsHost, "itemAddress">,
  folder: string,
  home = homedir(),
): Promise<string> {
  const address = await host.itemAddress(folder);
  if (address !== null) return address;
  const inside = path.relative(home, folder);
  if (inside === "") return "~";
  if (inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) {
    return folder;
  }
  return `~/${inside.split(path.sep).join("/")}`;
}

/**
 * The full path of a folder as a person types it or a chat's head names it: `~` and `~/…` start at
 * the home folder (on Windows `~\…` too); anything else stays as it is.
 */
export function expandHome(folder: string, home = homedir()): string {
  if (folder === "~") return home;
  if (folder.startsWith("~/") || folder.startsWith(`~${path.sep}`)) {
    return path.join(home, folder.slice(2));
  }
  return folder;
}
