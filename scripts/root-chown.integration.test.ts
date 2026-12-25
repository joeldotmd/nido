import { expect, test } from "bun:test";
import { chown, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// Runs as root in `scripts/root-tests.ts`. It checks that root there can give a file to another
// owner and group, as Core's owner and group tests do: in a rootless container, only the IDs its
// user namespace maps can be used.
test.skipIf(process.getuid?.() !== 0)(
  "root can give a file to another owner and group",
  async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "root-chown-"));
    try {
      const file = path.join(folder, "file");
      await writeFile(file, "");
      await chown(file, 1234, 5678);
      const after = await stat(file);
      expect([after.uid, after.gid]).toEqual([1234, 5678]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  },
);
