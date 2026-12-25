import { join } from "node:path";
import type { FileSystem } from "../../filesystem/filesystem.js";
import type { BlueprintEntry, SetupFinding } from "../types.js";
import { assertSafeHomePath } from "./path-safety.js";

export async function inspectBlueprintEntries(
  fs: FileSystem,
  homePath: string,
  entries: BlueprintEntry[],
): Promise<SetupFinding[]> {
  const findings: SetupFinding[] = [];

  for (const entry of entries) {
    await assertSafeHomePath(fs, homePath, entry.path);
    const fullPath = join(homePath, entry.path);
    const st = await fs.stat(fullPath);
    if (!st) {
      continue;
    }

    if (entry.kind === "directory") {
      if (st.kind !== "directory") {
        findings.push({
          id: `path-type-conflict:${entry.path}`,
          code: "path-type-conflict",
          severity: "conflict",
          message: `Path "${entry.path}" is expected to be a directory, but is a ${st.kind}`,
          path: fullPath,
        });
      }
    } else if (entry.kind === "file") {
      if (st.kind !== "file") {
        findings.push({
          id: `path-type-conflict:${entry.path}`,
          code: "path-type-conflict",
          severity: "conflict",
          message: `Path "${entry.path}" is expected to be a file, but is a ${st.kind}`,
          path: fullPath,
        });
      } else {
        const existingText = await fs.readText(fullPath);
        if (existingText !== entry.content) {
          findings.push({
            id: `file-content-mismatch:${entry.path}`,
            code: "file-content-mismatch",
            severity: "warning",
            message: `Existing file at "${entry.path}" differs from expected content`,
            path: fullPath,
            resolutions: ["keep-existing", "replace-with-nido", "rename-existing"],
          });
        }
      }
    }
  }

  return findings;
}
