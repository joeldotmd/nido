import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentStep } from "../acp/driver";
import { editsOnlyInside } from "./folder-edits";

let root: string;
let folder: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "nido-chats-folder-edits-")));
  folder = path.join(root, "repo");
  await mkdir(path.join(folder, "src"), { recursive: true });
  await writeFile(path.join(folder, "src", "answer.ts"), "export const answer = 41;\n");
  await writeFile(path.join(root, "outside.txt"), "outside\n");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const edit = (...paths: string[]): AgentStep => ({
  id: "toolu_1",
  title: "Edit",
  kind: "edit",
  status: "pending",
  locations: paths.map((each) => ({ path: each, line: null })),
  rawInput: { file_path: paths[0] },
  rawOutput: null,
});

/** The same edit, with the input the tool really runs with. */
const withInput = (step: AgentStep, rawInput: unknown): AgentStep => ({ ...step, rawInput });

const inFolder = (...names: string[]) => path.join(folder, ...names);

test("an edit of files inside the folder counts, also of a file not made yet", async () => {
  expect(await editsOnlyInside(edit(inFolder("src", "answer.ts")), folder)).toBe(true);
  expect(await editsOnlyInside(edit(inFolder("src", "new", "deep.ts")), folder)).toBe(true);
  expect(
    await editsOnlyInside(edit(inFolder("src", "answer.ts"), inFolder("readme.md")), folder),
  ).toBe(true);
});

test("an edit outside the folder, of a sensitive file, or that isn't an edit doesn't count", async () => {
  expect(await editsOnlyInside(edit(path.join(root, "outside.txt")), folder)).toBe(false);
  expect(await editsOnlyInside(edit(path.join(root, "new.txt")), folder)).toBe(false);
  expect(
    await editsOnlyInside(
      edit(inFolder("src", "answer.ts"), path.join(root, "outside.txt")),
      folder,
    ),
  ).toBe(false);
  expect(await editsOnlyInside(edit(inFolder(".env")), folder)).toBe(false);
  expect(await editsOnlyInside(edit(inFolder(".git", "config")), folder)).toBe(false);
  expect(await editsOnlyInside(edit(inFolder("certs", "site.pem")), folder)).toBe(false);
  // A path that goes up, a relative path, or no path at all.
  expect(await editsOnlyInside(edit(inFolder("..", "outside.txt")), folder)).toBe(false);
  expect(await editsOnlyInside(edit("src/answer.ts"), folder)).toBe(false);
  expect(await editsOnlyInside(edit(), folder)).toBe(false);
  expect(
    await editsOnlyInside({ ...edit(inFolder("src", "answer.ts")), kind: "execute" }, folder),
  ).toBe(false);
});

test("a link in the folder counts only where it really leads", async () => {
  await symlink(path.join(root, "outside.txt"), inFolder("outside-link.txt"));
  expect(await editsOnlyInside(edit(inFolder("outside-link.txt")), folder)).toBe(false);
  // A linked folder that leads outside, with a file not made yet in it.
  await symlink(root, inFolder("up"));
  expect(await editsOnlyInside(edit(inFolder("up", "new.txt")), folder)).toBe(false);
  // A link with an ordinary name to a sensitive file in the folder.
  await writeFile(inFolder(".env"), "TOKEN=1\n");
  await symlink(inFolder(".env"), inFolder("settings.txt"));
  expect(await editsOnlyInside(edit(inFolder("settings.txt")), folder)).toBe(false);
  // A folder next to it whose name starts the same isn't inside it.
  await mkdir(`${folder}-other`);
  expect(await editsOnlyInside(edit(path.join(`${folder}-other`, "a.ts")), folder)).toBe(false);
});

test("a chat folder reached through a link still holds its own files", async () => {
  const linked = path.join(root, "linked-repo");
  await symlink(folder, linked);
  expect(await editsOnlyInside(edit(path.join(linked, "src", "answer.ts")), linked)).toBe(true);
  expect(await editsOnlyInside(edit(inFolder("src", "answer.ts")), linked)).toBe(true);
});

test("the tool's own targets count too, not only the locations the agent shows", async () => {
  const shown = edit(inFolder("src", "answer.ts"));
  // A relative target is from the chat's folder.
  expect(await editsOnlyInside(withInput(shown, { file_path: "src/answer.ts" }), folder)).toBe(
    true,
  );
  expect(await editsOnlyInside(withInput(shown, { file_path: inFolder(".env") }), folder)).toBe(
    false,
  );
  expect(await editsOnlyInside(withInput(shown, { file_path: ".env" }), folder)).toBe(false);
  expect(
    await editsOnlyInside(withInput(shown, { file_path: path.join(root, "outside.txt") }), folder),
  ).toBe(false);
  expect(await editsOnlyInside(withInput(shown, { file_path: "../outside.txt" }), folder)).toBe(
    false,
  );
  expect(
    await editsOnlyInside(withInput(shown, { notebook_path: path.join(root, "a.ipynb") }), folder),
  ).toBe(false);
  // A patch names its files in `changes`.
  const patch = (...files: string[]) =>
    withInput(shown, { changes: Object.fromEntries(files.map((file) => [file, {}])) });
  expect(await editsOnlyInside(patch(inFolder("src", "answer.ts")), folder)).toBe(true);
  expect(
    await editsOnlyInside(patch(inFolder("src", "answer.ts"), path.join(root, "x.ts")), folder),
  ).toBe(false);
  // An input that names no file it writes asks.
  expect(await editsOnlyInside(withInput(shown, {}), folder)).toBe(false);
  expect(await editsOnlyInside(withInput(shown, null), folder)).toBe(false);
  expect(await editsOnlyInside(withInput(shown, { file: inFolder("a.ts") }), folder)).toBe(false);
});

test("an edit of an agent's own settings inside the folder asks", async () => {
  for (const names of [
    [".claude", "settings.local.json"],
    [".claude", "hooks", "run.sh"],
    [".mcp.json"],
    [".vscode", "tasks.json"],
    [".husky", "pre-commit"],
    [".devcontainer", "devcontainer.json"],
    [".bashrc"],
    [".gitconfig"],
    [".envrc"],
  ]) {
    expect(await editsOnlyInside(edit(inFolder(...names)), folder), names.join("/")).toBe(false);
  }
  // Also when only the tool's own target is one, or a link leads to one.
  const shown = edit(inFolder("src", "answer.ts"));
  expect(
    await editsOnlyInside(withInput(shown, { file_path: ".claude/settings.json" }), folder),
  ).toBe(false);
  await mkdir(inFolder(".claude"));
  await symlink(inFolder(".claude", "settings.json"), inFolder("notes.json"));
  expect(await editsOnlyInside(edit(inFolder("notes.json")), folder)).toBe(false);
});

test("a link to a file not made yet counts where it leads", async () => {
  await symlink(inFolder(".env"), inFolder("env-link"));
  expect(await editsOnlyInside(edit(inFolder("env-link")), folder)).toBe(false);
  await symlink(path.join(root, "new-outside.txt"), inFolder("out-link"));
  expect(await editsOnlyInside(edit(inFolder("out-link")), folder)).toBe(false);
  await symlink("../new-outside.txt", inFolder("up-link"));
  expect(await editsOnlyInside(edit(inFolder("up-link")), folder)).toBe(false);
  await symlink("src/new.ts", inFolder("in-link"));
  expect(await editsOnlyInside(edit(inFolder("in-link")), folder)).toBe(true);
  await symlink(inFolder("loop-b"), inFolder("loop-a"));
  await symlink(inFolder("loop-a"), inFolder("loop-b"));
  expect(await editsOnlyInside(edit(inFolder("loop-a")), folder)).toBe(false);
});
