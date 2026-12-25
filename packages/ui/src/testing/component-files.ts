import path from "node:path";

/** The repository's root folder. */
export const repoRoot = path.resolve(import.meta.dir, "../../../..");

/**
 * Component code: every source and style file in the apps and packages, except stories, tests and
 * `tokens.css`, which defines the shared values. Paths are relative to the repository's root.
 */
export function componentFiles(): string[] {
  // The glob gives `\` paths on Windows; `/` keeps the filter and the messages the same everywhere.
  return [
    ...new Bun.Glob("{apps,packages}/*/{src,styles}/**/*.{ts,tsx,css}").scanSync({ cwd: repoRoot }),
  ]
    .map((file) => file.replaceAll(path.sep, "/"))
    .filter(
      (file) =>
        !/\.(stories|test|integration\.test)\.tsx?$/.test(file) &&
        file !== "packages/ui/src/tokens.css",
    );
}
