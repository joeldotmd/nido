import type { SetupMode, SetupPreset } from "./types.js";
import { minimalPreset } from "./minimal.js";
import { fullPreset } from "./full.js";
import { customizePreset } from "./customize.js";

export * from "./types.js";
export { minimalPreset } from "./minimal.js";
export { fullPreset } from "./full.js";
export { customizePreset } from "./customize.js";

export function getSetupPreset(mode: SetupMode): SetupPreset {
  switch (mode) {
    case "minimal":
      return minimalPreset;
    case "full":
      return fullPreset;
    case "customize":
      return customizePreset;
    default:
      throw new Error(`Unknown setup preset mode: "${mode}"`);
  }
}
