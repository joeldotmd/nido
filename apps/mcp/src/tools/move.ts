import { createMovePreviews } from "../move-previews.js";
import { createPreviewMoveTool } from "./preview-move.js";
import { createRunMoveTool } from "./run-move.js";

/** Call once per connection so both tools share the same previews. */
export function createMoveTools() {
  const previews = createMovePreviews();
  return {
    previewMoveTool: createPreviewMoveTool(previews),
    runMoveTool: createRunMoveTool(previews),
  };
}
