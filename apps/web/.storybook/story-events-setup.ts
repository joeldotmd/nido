import { beforeEach } from "vitest";
import { commands } from "vitest/browser";

// Wait for Node to record the start before the story can block the browser page.
beforeEach(async ({ task }) => {
  await commands.storyStarted(task.name);
});
