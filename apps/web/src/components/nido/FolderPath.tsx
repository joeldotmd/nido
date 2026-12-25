import { InlineCode } from "./code/InlineCode";

/**
 * A folder of the Nest named in text: its path as inline code, or the Nest's name as plain text for
 * the Nest's top (`path` ".").
 */
export function FolderPath({ path, nestName }: { path: string; nestName: string }) {
  return path === "." ? nestName : <InlineCode>{path}</InlineCode>;
}
