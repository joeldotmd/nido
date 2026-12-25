import {
  numberSettingProblem,
  SETTING_UNITS,
  sourceLimitMessage,
  sourceLimitProblem,
  type NumberSettingKey,
  type SourceLimitKey,
} from "@nido/core/setting-choices";

/** What the user typed in each limit field and hasn't saved; a field without one shows its value. */
export type SourceLimitDrafts = Partial<Record<SourceLimitKey, string>>;

/** The limits the settings use now. */
export type SourceLimitValues = Readonly<Record<SourceLimitKey, number>>;

/** What leaving one limit field does with the pair. */
export type SourceLimitCommit = {
  /** The limits to save in one request, or null to save nothing. */
  save: Partial<Record<SourceLimitKey, number>> | null;
  /** Each field's problem afterwards; a field missing here shows none. */
  problems: Partial<Record<SourceLimitKey, string>>;
};

export const otherLimit = (key: SourceLimitKey): SourceLimitKey =>
  key === "source.warnAboveMB" ? "source.downloadOnlyAboveMB" : "source.warnAboveMB";

/**
 * A number field's text as a number, or why it can't be one. Only the checks one number setting
 * makes on its own.
 */
export function parseNumberDraft(
  key: NumberSettingKey,
  draft: string,
): number | { problem: string } {
  const text = draft.trim();
  // A number field's value is empty for text that isn't a number, too.
  if (text === "") return { problem: "Unable to save: enter a number." };
  const value = Number(text);
  const reason = numberSettingProblem(key, value);
  return reason
    ? { problem: `Unable to save ${text} ${SETTING_UNITS[key]}: it ${reason}.` }
    : value;
}

/**
 * Leaving one of the two Source mode limit fields (`edited`) checks its value against the other
 * field's pending value when that's a valid number, else against its saved value. A crossed pair
 * puts its error on the edited field and saves nothing; a pair that fits saves every pending value
 * at once. A field whose own value isn't valid keeps its error and isn't saved.
 */
export function commitSourceLimit(
  edited: SourceLimitKey,
  drafts: SourceLimitDrafts,
  saved: SourceLimitValues,
): SourceLimitCommit {
  const other = otherLimit(edited);
  const editedDraft = drafts[edited];
  const editedValue =
    editedDraft === undefined ? saved[edited] : parseNumberDraft(edited, editedDraft);
  const otherDraft = drafts[other];
  const otherParsed = otherDraft === undefined ? saved[other] : parseNumberDraft(other, otherDraft);
  const problems: Partial<Record<SourceLimitKey, string>> = {};
  if (typeof otherParsed !== "number") problems[other] = otherParsed.problem;
  if (typeof editedValue !== "number") {
    problems[edited] = editedValue.problem;
    // The other field's pending value still has to fit the saved one; say so if it doesn't.
    if (typeof otherParsed === "number" && otherDraft !== undefined) {
      const otherCrossed = sourceLimitProblem(other, otherParsed, saved);
      if (otherCrossed) problems[other] = sourceLimitMessage(otherCrossed, "this limit");
    }
    return { save: null, problems };
  }
  const otherValue = typeof otherParsed === "number" ? otherParsed : saved[other];
  const values: SourceLimitValues =
    edited === "source.warnAboveMB"
      ? { "source.warnAboveMB": editedValue, "source.downloadOnlyAboveMB": otherValue }
      : { "source.warnAboveMB": otherValue, "source.downloadOnlyAboveMB": editedValue };
  const crossed = sourceLimitProblem(edited, editedValue, values);
  if (crossed) {
    problems[edited] = sourceLimitMessage(crossed, "this limit");
    return { save: null, problems };
  }
  const save: Partial<Record<SourceLimitKey, number>> = {};
  if (editedValue !== saved[edited]) save[edited] = editedValue;
  if (typeof otherParsed === "number" && otherParsed !== saved[other]) save[other] = otherParsed;
  return { save: Object.keys(save).length > 0 ? save : null, problems };
}
