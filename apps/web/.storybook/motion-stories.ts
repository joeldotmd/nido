// The browser has to load a file before Storybook can check its tags. Limit the motion
// project to files with motion stories. Paths start at apps/web, and motion-stories.test.ts
// checks for missing or extra files whenever tags change.
export const motionStoryFiles = [
  "src/components/chats/StatusLine.stories.tsx",
  "src/components/nido/ConnectionNotice.stories.tsx",
  "src/components/nido/page/BlockHandle.stories.tsx",
  "src/components/nido/preview/PreviewMode.stories.tsx",
  "../../packages/ui/src/components/context-menu.stories.tsx",
  "../../packages/ui/src/components/dialog.stories.tsx",
  "../../packages/ui/src/components/dropdown-menu.stories.tsx",
  "../../packages/ui/src/components/tooltip.stories.tsx",
  "../../packages/ui/src/panels/SidePanel.stories.tsx",
];
