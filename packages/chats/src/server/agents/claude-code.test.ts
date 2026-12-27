import { describe, expect, test } from "bun:test";
import v1Command from "../../testing/fixtures/claude-code/claude-v1-permission-command.json";
import v1Edit from "../../testing/fixtures/claude-code/claude-v1-permission-edit.json";
import v1Plan from "../../testing/fixtures/claude-code/claude-v1-permission-plan.json";
import v1ReadOutside from "../../testing/fixtures/claude-code/claude-v1-permission-read-outside.json";
import v1WriteOutside from "../../testing/fixtures/claude-code/claude-v1-permission-write-outside.json";
import v1SessionNew from "../../testing/fixtures/claude-code/claude-v1-session-new.json";
import v2Command from "../../testing/fixtures/claude-code/claude-v2-permission-command.json";
import v2Edit from "../../testing/fixtures/claude-code/claude-v2-permission-edit.json";
import v2WriteOutside from "../../testing/fixtures/claude-code/claude-v2-permission-write-outside.json";
import v2SessionNew from "../../testing/fixtures/claude-code/claude-v2-session-new.json";
import type { PermissionRequest } from "../acp/driver";
import {
  claudeCodeAnswer,
  claudeCodeModes,
  claudeCodeRequestOptions,
  claudeCodeSessionAfterError,
  claudeCodeStartMode,
  claudeCodeStartNotice,
  claudeIsTooOld,
  claudeTooOldNotice,
  claudeVersion,
  oldestCheckedClaude,
} from "./claude-code";

// Claude Code's tables against example requests and sessions in its adapter's shapes (the
// fixtures), and its notices. `claude-code.integration.test.ts` replays whole example turns.

/** A permission request from the fixtures, as the engine gets it. Only the options matter here. */
function request(recorded: { options: { optionId: string; name: string }[] }): PermissionRequest {
  return {
    sessionId: "session-1",
    title: null,
    description: null,
    step: null,
    options: recorded.options.map(({ optionId, name }) => ({ id: optionId, name })),
  };
}

const toolRequests = [
  v1Edit,
  v1Command,
  v1ReadOutside,
  v1WriteOutside,
  v2Edit,
  v2Command,
  v2WriteOutside,
];

describe("Claude Code's modes", () => {
  test("are the ones its adapter offers, with the names it shows", () => {
    const table = claudeCodeModes.map(({ id, name }) => ({ id, name }));
    const v1Modes = v1SessionNew.response.result.modes.availableModes.map(({ id, name }) => ({
      id,
      name,
    }));
    // Version 2 has no list of modes: the mode is a config option.
    const v2Mode = v2SessionNew.response.result.configOptions.find(
      (option) => option.configId === "mode",
    );
    const v2Modes = v2Mode?.options?.map(({ value, name }) => ({ id: value, name })) ?? [];
    expect(v1Modes).toEqual(table);
    expect(v2Modes).toEqual(table);
  });

  test("start in Manual, and only Bypass permissions is risky", () => {
    expect(claudeCodeModes.find(({ id }) => id === claudeCodeStartMode)?.name).toBe("Manual");
    expect(claudeCodeModes.filter(({ risky }) => risky).map(({ id }) => id)).toEqual([
      "bypassPermissions",
    ]);
  });
});

describe("Claude Code's permission options", () => {
  test("cover every option in the example requests", () => {
    for (const recorded of [...toolRequests, v1Plan]) {
      expect(claudeCodeRequestOptions(request(recorded))).not.toContain(null);
    }
  });

  test("answer allow once and deny by ID, and never allow always", () => {
    for (const recorded of toolRequests) {
      expect(claudeCodeAnswer(request(recorded), "allow-once")).toEqual({ optionId: "allow-once" });
      expect(claudeCodeAnswer(request(recorded), "deny")).toEqual({ optionId: "reject" });
    }
  });

  test("leave a plan to the user", () => {
    expect(claudeCodeAnswer(request(v1Plan), "allow-once")).toBeNull();
    expect(claudeCodeAnswer(request(v1Plan), "deny")).toBeNull();
  });

  test("never answer a request with an option ID they don't know", () => {
    const newer = request({
      options: [...v1Edit.options, { optionId: "allow-for-folder", name: "Yes, for this folder" }],
    });
    expect(claudeCodeRequestOptions(newer).at(-1)).toBeNull();
    expect(claudeCodeAnswer(newer, "allow-once")).toBeNull();
    expect(claudeCodeAnswer(newer, "deny")).toBeNull();
  });

  test("don't answer by a kind, nor with an option the request doesn't offer", () => {
    const allowOnly = request({ options: [{ optionId: "allow-once", name: "Yes" }] });
    expect(claudeCodeAnswer(allowOnly, "deny")).toBeNull();
    // `toString` is on every object: the table is looked up by its own IDs only.
    expect(
      claudeCodeRequestOptions(request({ options: [{ optionId: "toString", name: "?" }] })),
    ).toEqual([null]);
  });
});

describe("the installed claude's version", () => {
  test("is read from its answer to --version", () => {
    expect(claudeVersion("2.1.327 (Claude Code)\n")).toBe("2.1.327");
    expect(claudeVersion("Claude Code\n")).toBeNull();
  });

  test("is too old below the oldest version Chats has checked", () => {
    expect(oldestCheckedClaude).toBe("2.1.327");
    expect(claudeIsTooOld("2.1.326")).toBe(true);
    expect(claudeIsTooOld("2.0.999")).toBe(true);
    expect(claudeIsTooOld("2.1.327")).toBe(false);
    expect(claudeIsTooOld("2.1.1000")).toBe(false);
    expect(claudeIsTooOld("10.0.0")).toBe(false);
  });

  test("too old, offers the update and never runs it", () => {
    expect(claudeTooOldNotice({ path: "/usr/local/bin/claude", version: "2.1.300" })).toEqual({
      text: "Claude Code 2.1.300 may not work in Chats. Update it to 2.1.327 or later.",
      command: "claude update",
    });
    expect(claudeTooOldNotice({ path: "/usr/local/bin/claude", version: "2.1.331" })).toBeNull();
    expect(claudeTooOldNotice({ path: "/usr/local/bin/claude", version: null })).toBeNull();
  });
});

test.each([
  ["Internal error: Claude Code stopped. Resume the session to continue.", { reason: null }],
  [
    "Internal error: Claude Code could not start again. Resume the session to continue.",
    { reason: null },
  ],
  [
    "Sign in to the gateway. Then resume the session to continue.",
    { reason: "Sign in to the gateway." },
  ],
  ["Internal error: The model is overloaded.", null],
])("maps the error %p to %p", (message, session) => {
  expect(claudeCodeSessionAfterError(message)).toEqual(session);
});

describe("Claude Code that doesn't start", () => {
  test("says to sign in when it isn't signed in", () => {
    // What the adapter answers the first prompt when Claude Code has no sign-in.
    expect(
      claudeCodeStartNotice(
        { reason: "error", code: -32000, message: "Authentication required" },
        "Claude Agent",
      ),
    ).toEqual({
      text: "Sign-in required. You must sign in to Claude Agent to continue.",
      command: null,
    });
  });

  test("says when claude isn't installed, and gives any other reason as it came", () => {
    expect(claudeCodeStartNotice({ reason: "not-installed" }, "Claude Agent")).toEqual({
      text: "Unable to start Claude Agent: `claude` isn't installed on this computer",
      command: null,
    });
    expect(
      claudeCodeStartNotice(
        { reason: "error", code: -32603, message: "Invalid proxy URL." },
        "Claude Agent",
      ),
    ).toEqual({ text: "Invalid proxy URL.", command: null });
  });
});
