import { sourceLimitProblem, type SourceLimitKey } from "@nido/core/setting-choices";
import { describe, expect, it } from "vitest";
import {
  commitSourceLimit,
  otherLimit,
  type SourceLimitDrafts,
  type SourceLimitValues,
} from "./source-limit-pair";

const WARN = "source.warnAboveMB";
const DOWNLOAD = "source.downloadOnlyAboveMB";
const saved: SourceLimitValues = { [WARN]: 5, [DOWNLOAD]: 50 };

/** Whether a pair is crossed: the Download-only limit below the warning limit. */
const crossed = (values: SourceLimitValues) =>
  sourceLimitProblem(DOWNLOAD, values[DOWNLOAD], values) !== null;

describe("commitSourceLimit", () => {
  it("puts a crossed pair's error on the field just edited, and saves nothing", () => {
    // The user's first case: Warning limit 60 with Download-only at 50.
    expect(commitSourceLimit(WARN, { [WARN]: "60" }, saved)).toEqual({
      save: null,
      problems: { [WARN]: "Unable to set this limit higher than the Download-only limit (50 MB)." },
    });
    expect(commitSourceLimit(DOWNLOAD, { [DOWNLOAD]: "3" }, saved)).toEqual({
      save: null,
      problems: { [DOWNLOAD]: "Unable to set this limit lower than the warning limit (5 MB)." },
    });
  });

  it("checks against the other field's pending value, and saves both once they fit", () => {
    // The user's second case: then Download-only 70, which fits the pending 60.
    expect(commitSourceLimit(DOWNLOAD, { [WARN]: "60", [DOWNLOAD]: "70" }, saved)).toEqual({
      save: { [DOWNLOAD]: 70, [WARN]: 60 },
      problems: {},
    });
    // Still crossed against the pending 60: the error moves to the field just edited.
    expect(commitSourceLimit(DOWNLOAD, { [WARN]: "60", [DOWNLOAD]: "55" }, saved)).toEqual({
      save: null,
      problems: { [DOWNLOAD]: "Unable to set this limit lower than the warning limit (60 MB)." },
    });
  });

  it("leaves a field whose own value isn't valid with its own error, and unsaved", () => {
    expect(commitSourceLimit(DOWNLOAD, { [WARN]: "", [DOWNLOAD]: "70" }, saved)).toEqual({
      save: { [DOWNLOAD]: 70 },
      problems: { [WARN]: "Unable to save: enter a number." },
    });
    expect(commitSourceLimit(WARN, { [WARN]: "0" }, saved)).toEqual({
      save: null,
      problems: { [WARN]: "Unable to save 0 MB: it must be more than 0." },
    });
  });

  it("saves nothing when the value is already the saved one", () => {
    expect(commitSourceLimit(WARN, { [WARN]: "5" }, saved)).toEqual({ save: null, problems: {} });
  });

  it("never saves a crossed pair, in any order of edits", () => {
    const texts = ["1", "5", "20", "50", "60", "80", "", "x", "-1"];
    const keys: SourceLimitKey[] = [WARN, DOWNLOAD];
    let checked = 0;
    // Every short sequence of edits, each typed into a field and then committed.
    const walk = (state: SourceLimitValues, drafts: SourceLimitDrafts, depth: number) => {
      if (depth === 0) return;
      for (const key of keys) {
        for (const text of texts) {
          const next = { ...drafts, [key]: text };
          const { save, problems } = commitSourceLimit(key, next, state);
          checked += 1;
          const after = { ...state, ...save };
          expect(crossed(after)).toBe(false);
          if (save === null && problems[key] === undefined) {
            // Nothing to save means the edited value is the saved one.
            expect(Number(text)).toBe(state[key]);
          }
          // The other field has an error only for its own bad value, or, while the edited
          // field's value isn't valid, for crossing the saved limit.
          const otherProblem = problems[otherLimit(key)];
          if (otherProblem !== undefined && !otherProblem.startsWith("Unable to save")) {
            expect(problems[key]).toMatch(/^Unable to save/);
          }
          const left = save
            ? Object.fromEntries(Object.entries(next).filter(([name]) => !(name in save)))
            : next;
          walk(after, left, depth - 1);
        }
      }
    };
    walk(saved, {}, 3);
    expect(checked).toBeGreaterThan(1000);
  });
});
