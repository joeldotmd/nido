import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadCsf } from "storybook/internal/csf-tools";
import { expect, test } from "vitest";
import { motionStoryFiles } from "./motion-stories";

const web = path.resolve(import.meta.dirname, "..");
const roots = ["src", "../../packages/ui/src", "../../packages/chats/src"];

test("the motion project's list has exactly the files with stories tagged motion", () => {
  const tagged = roots
    .flatMap((root) => globSync(`${root}/**/*.stories.tsx`, { cwd: web }))
    .filter((file) => {
      const csf = loadCsf(readFileSync(path.join(web, file), "utf8"), {
        fileName: file,
        makeTitle: (title) => title ?? file,
      }).parse();
      return csf.stories.some((story) => story.tags?.includes("motion"));
    });
  expect([...motionStoryFiles].sort()).toEqual(
    tagged.map((file) => path.normalize(file).replaceAll("\\", "/")).sort(),
  );
});
