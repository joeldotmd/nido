import { realpath, rm } from "node:fs/promises";
import path from "node:path";

const workspaceDirectory = path.resolve(import.meta.dirname, "..");
const [actualWorkingDirectory, expectedWorkingDirectory] = await Promise.all([
  realpath(process.cwd()),
  realpath(workspaceDirectory),
]);

if (actualWorkingDirectory !== expectedWorkingDirectory) {
  throw new Error(
    `Storybook must run from the Web workspace. Expected cwd ${expectedWorkingDirectory}, received ${actualWorkingDirectory}.`,
  );
}

const cacheDirectories = [
  path.resolve(import.meta.dirname, "../../../node_modules/.cache/storybook"),
  path.resolve(import.meta.dirname, "../node_modules/.cache/storybook"),
];

await Promise.all(
  cacheDirectories.map((cacheDirectory) => rm(cacheDirectory, { recursive: true, force: true })),
);
