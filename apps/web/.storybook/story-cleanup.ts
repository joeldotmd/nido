import { afterAll } from "vitest";
import { closeStoryGates } from "./story-gate";

// Give React time to remove the popup listeners from the parent page before
// Vitest removes this file’s iframe.
afterAll(async () => {
  closeStoryGates();
  await new Promise((resolve) => setTimeout(resolve, 0));
});
