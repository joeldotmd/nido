import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { formatShellPath } from "./setup-format.js";

test("quotes a path for the shell only where it needs it", () => {
  expect(formatShellPath(join(homedir(), ".local", "nido"))).toBe("~/.local/nido");
  expect(formatShellPath(join(homedir(), "Library", "Application Support", "nido"))).toBe(
    '~/"Library/Application Support/nido"',
  );
  expect(formatShellPath("/srv/my $files")).toBe('"/srv/my \\$files"');
});
