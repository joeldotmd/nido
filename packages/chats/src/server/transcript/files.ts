import path from "node:path";
import { MessageFileSchema, type MessageFile } from "../../contract";
import { markerLine, oneLine, type MarkerValue } from "./markers";

// Each link stores the file's name and path. Moving a file in Nido rewrites the link,
// so the next transcript read follows the new path. A chat already open in the service
// calls `followFiles` before writing, showing its timeline, or starting a retry.

const linkLine = /^- \[((?:\\.|[^\\\]])*)\]\((.*)\)$/;

/** File links are relative to the transcript folder in the Nest. */
export function filesBlock(files: readonly MessageFile[], folder: string): string {
  const lines = files.map(({ name, path }) => {
    const text = oneLine(name).replace(/[\\`*_[\]<>&~]/g, "\\$&");
    return path === null ? `- ${text}` : `- [${text}](${destination(folder, path)})`;
  });
  const list = files.map(({ kind, size, dimensions }) => ({
    kind,
    size,
    ...(dimensions && { dimensions }),
  }));
  return [markerLine("files", { list }), ...lines].join("\n");
}

/** Throws if the links don't match the list in the marker. */
export function readFiles(
  list: MarkerValue | undefined,
  lines: readonly string[],
  folder: string,
): MessageFile[] {
  if (!Array.isArray(list) || list.length === 0 || list.length !== lines.length) {
    throw new Error("The marker `nido:files` doesn't match its files.");
  }
  return lines.map((line, at) => {
    const link = linkLine.exec(line);
    return MessageFileSchema.parse({
      ...Object(list[at]),
      name: unescaped(link?.[1] ?? line.slice(2)),
      path: link ? nestPath(folder, link[2] ?? "") : null,
    });
  });
}

function destination(folder: string, file: string): string {
  return path.posix
    .relative(`/${folder}`, `/${file}`)
    .replace(/[%#?<>\\()&\s]/g, (character) =>
      character < "\x80"
        ? `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
        : encodeURIComponent(character),
    );
}

/** Returns null if the link points outside the Nest. */
function nestPath(folder: string, link: string): string | null {
  const written = link.replace(/^<(.*)>$/, "$1");
  if (written.startsWith("/") || /^[a-z][a-z\d+.-]*:/i.test(written)) return null;
  try {
    const target = decodeURIComponent(unescaped(written));
    // Windows treats both slashes and backslashes as path separators.
    const onWindows = path.posix.join(folder, target.replaceAll("\\", "/"));
    const file = path.posix.join(folder, target);
    return leadsOut(onWindows) || leadsOut(file) ? null : file;
  } catch {
    return null;
  }
}

const leadsOut = (file: string) => file === ".." || file.startsWith("../");

const unescaped = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
