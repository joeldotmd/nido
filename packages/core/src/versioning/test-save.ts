/** For tests in other packages, which can't import what writes versions. */
import { saveNestHistory } from "./save-nest.js";
import { openVersioning } from "./versioning-context.js";
import { testDevice } from "./test-helpers.js";

/** Saves a test Nest as the monitor would, at this time. */
export async function saveTestVersion(homePath: string, nestRoot: string, now: Date) {
  const context = await openVersioning(homePath, {
    device: testDevice(),
    now: () => now,
    freeBytes: async () => null,
  });
  const { status } = await saveNestHistory(context, { nestRoot, reason: "manual" });
  if (status !== "done") throw new Error(`The test version wasn't saved: ${status}`);
}
