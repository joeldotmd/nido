import type { SetupPreset } from "./types.js";
import { fullPreset } from "./full.js";

export const customizePreset: SetupPreset = {
  ...fullPreset,
  mode: "customize",
  editable: true,
};
