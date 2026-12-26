import type { StorybookConfig } from "@storybook/react-vite";
import config from "../.storybook/main.ts";
import { motionStoryFiles } from "../.storybook/motion-stories.ts";

// Storybook’s Vitest plugin chooses files from `stories` and ignores Vitest’s `include`.
// It treats the config folder’s parent as the project root, so this folder sits beside
// .storybook to keep both projects rooted at apps/web.
const motionConfig: StorybookConfig = {
  ...config,
  stories: motionStoryFiles.map((file) => `../${file}`),
};

export default motionConfig;
