import { homedir, userInfo } from "node:os";
import type { SetupApproval, SetupDraft, SetupResolutionOption } from "./types.js";

export { createSetupBlueprint } from "./blueprint/blueprint.js";
export { executeSetupBlueprint } from "./execution/execution.js";

export function buildApproval(
  acknowledgedFindings: string[] = [],
  resolutions: Record<string, SetupResolutionOption> = {},
): SetupApproval {
  return {
    confirmed: true,
    acknowledgedFindings,
    resolutions,
  };
}

export function beginSetup(): SetupDraft {
  let username = "user";
  try {
    username = userInfo().username || "user";
  } catch {
    // fallback
  }

  return {
    homeBasePath: homedir(),
    nest: {
      displayName: `${username}-nest`,
    },
    mode: "minimal",
  };
}
