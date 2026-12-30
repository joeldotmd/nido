import {
  DEFAULT_HIDDEN_PATTERNS,
  hidePatternProblem,
  SETTING_TEXT,
} from "@nido/core/setting-choices";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Input } from "@nido/ui";
import { TextSkeleton } from "@/components/nido/TextSkeleton";
import { useSettings } from "@/settings/settings-context";
import type { PatternListSettingKey } from "./settings-categories";
import { settingsListClass, SettingsListSkeleton } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

/** Why `pattern` can't join `patterns`, as a message to show, or null when it can. */
function addProblem(pattern: string, patterns: readonly string[]): string | null {
  if (pattern === "") return "Unable to add an empty pattern.";
  if (patterns.includes(pattern)) return `Unable to add "${pattern}": it's already in the list.`;
  const problem = hidePatternProblem(pattern);
  return problem && `Unable to add "${pattern}": it ${problem}.`;
}

const rowClass =
  "flex flex-wrap items-center justify-between gap-x-(--pattern-row-gap) py-(--settings-list-row-padding-y) pr-(--settings-list-row-padding-end) pl-(--settings-list-row-padding-start)";

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((pattern, index) => pattern === b[index]);

/**
 * A new pattern is checked as Core checks it, so one Core would refuse is never sent. Every change
 * saves the whole list at once; the stream brings it back.
 */
export function PatternListSetting({ settingKey }: { settingKey: PatternListSettingKey }) {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    settingKey,
    snapshot?.values[settingKey],
  );
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    problem ?? error,
  );
  const { title, description } = SETTING_TEXT[settingKey];
  const disabled = block !== null || shown === undefined;
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // After a Remove, focus moves to the Remove button that took its place, or the field.
  const [focusAfterRemove, setFocusAfterRemove] = useState<number | null>(null);

  useEffect(() => {
    if (focusAfterRemove === null) return;
    const buttons = listRef.current?.querySelectorAll("button") ?? [];
    const next = buttons[Math.min(focusAfterRemove, buttons.length - 1)];
    (next ?? inputRef.current)?.focus();
    setFocusAfterRemove(null);
  }, [focusAfterRemove]);

  function add(event: FormEvent) {
    event.preventDefault();
    if (!shown) return;
    const pattern = draft.trim();
    const reason = addProblem(pattern, shown);
    setProblem(reason);
    if (reason) return;
    setDraft("");
    void choose([...shown, pattern]);
  }

  function remove(index: number) {
    if (!shown) return;
    setProblem(null);
    setFocusAfterRemove(index);
    void choose(shown.filter((_, at) => at !== index));
  }

  function restoreDefaults() {
    setProblem(null);
    if (shown && !sameList(shown, DEFAULT_HIDDEN_PATTERNS)) void choose(DEFAULT_HIDDEN_PATTERNS);
  }

  return (
    <div role="group" aria-labelledby={titleId} aria-describedby={descriptionId} className="pb-3">
      <SettingsRow
        title={title}
        description={description}
        titleId={titleId}
        descriptionId={descriptionId}
      >
        <Button variant="outline" size="sm" disabled={disabled} onClick={restoreDefaults}>
          Restore defaults
        </Button>
      </SettingsRow>
      <div className="space-y-2">
        {shown === undefined ? (
          <SettingsListSkeleton
            count={DEFAULT_HIDDEN_PATTERNS.length}
            rowClassName={rowClass}
            row={(index) => (
              <>
                <code className="nido-inline-code">
                  <TextSkeleton length={DEFAULT_HIDDEN_PATTERNS[index]!.length} />
                </code>
                <Button variant="ghost" size="sm">
                  Remove
                </Button>
              </>
            )}
          />
        ) : shown.length === 0 ? (
          <p className="nido-settings-description">No patterns.</p>
        ) : (
          <ul ref={listRef} aria-labelledby={titleId} className={settingsListClass}>
            {shown.map((pattern, index) => (
              // A hand-edited file may list a pattern twice.
              <li key={`${index}-${pattern}`} className={rowClass}>
                <code className="nido-inline-code min-w-0 break-all">{pattern}</code>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove ${pattern}`}
                  disabled={disabled}
                  onClick={() => remove(index)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="flex flex-wrap gap-2">
          <Input
            ref={inputRef}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setProblem(null);
            }}
            disabled={disabled}
            aria-label="Pattern to hide"
            aria-describedby={describedBy}
            aria-invalid={problem !== null}
            placeholder="**/*.log"
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-[1_1_10rem] font-mono"
          />
          <Button type="submit" variant="outline" disabled={disabled}>
            Add
          </Button>
        </form>
        {shownError && <SettingsMessage id={errorId} error={shownError} />}
      </div>
    </div>
  );
}
