import { findRegisteredNestAt } from "../content/catalog-home.js";
import type { WordIndexPlace } from "../content/word-index/known-texts.js";
import { repositoryIndexId, wordIndexPath } from "../content/word-index/place.js";
import type { ActionContext } from "./context.js";

/**
 * Outside a Nest, only repository roots under the Home's `repos` folder can have an index.
 * Search reads files directly if the index is missing or it can't read the Home's list of Nests.
 */
export async function wordIndexFor({
  homePath,
  nestRoot,
  folder,
}: Pick<ActionContext, "homePath" | "nestRoot" | "folder">): Promise<WordIndexPlace | undefined> {
  if (homePath === undefined) return undefined;
  if (nestRoot === undefined) {
    return { path: wordIndexPath(homePath, await repositoryIndexId(folder)), rootPath: folder };
  }
  const nest = await findRegisteredNestAt(homePath, nestRoot).catch(() => null);
  return nest ? { path: wordIndexPath(homePath, nest.id), rootPath: nestRoot } : undefined;
}
