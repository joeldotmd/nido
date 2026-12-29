import {
  CUSTOM_RETENTION_TEXT,
  customRetentionProblem,
  SETTING_TEXT,
  TRASH_RETENTION_AS_CUSTOM,
  TRASH_RETENTION_CHOICES,
  TRASH_RETENTION_UNIT_CHOICES,
  TRASH_RETENTION_UNITS,
  TRASH_RETENTION_VALUES,
  type CustomTrashRetention,
} from "@nido/core/setting-choices";
import { useState, type KeyboardEvent } from "react";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { SelectSkeleton } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

type RetentionUnit = CustomTrashRetention["unit"];

/** Custom picked from Never has no time to start from: an empty field, in days. */
const FIRST_CUSTOM_UNIT: RetentionUnit = "days";

function unitLabel(unit: RetentionUnit): string {
  return TRASH_RETENTION_UNIT_CHOICES.find((choice) => choice.value === unit)?.label ?? unit;
}

/** The amount field's text as a whole number of `unit`s, or why it can't be saved. */
function parseAmount(draft: string, unit: RetentionUnit): number | { problem: string } {
  const text = draft.trim();
  if (text === "") return { problem: "Unable to save: enter a number." };
  const amount = Number(text);
  const reason = customRetentionProblem(amount);
  return reason
    ? { problem: `Unable to save ${text} ${unitLabel(unit).toLowerCase()}: it ${reason}.` }
    : amount;
}

/**
 * Custom starts at the time already chosen. From Never the amount field starts empty and nothing is
 * saved until an amount is typed. The amount saves on Enter or when the field loses focus, the unit
 * when picked. An amount Core's `customRetentionProblem()` refuses shows why under the row and
 * isn't sent.
 */
export function TrashRetentionSetting() {
  const { snapshot } = useSettings();
  const { title, description } = SETTING_TEXT["trash.retention"];
  const { shown, choose, block, error } = useSettingChoice(
    "trash.retention",
    snapshot?.values["trash.retention"],
    `Unable to save ${title}: Nido couldn't confirm that the setting was saved.`,
  );
  // Custom picked from Never, with no amount saved yet; it counts only while Never is saved.
  const [customFromNever, setCustomFromNever] = useState(false);
  const [pendingUnit, setPendingUnit] = useState<RetentionUnit>(FIRST_CUSTOM_UNIT);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    problem ?? error,
  );
  const disabled = block !== null;

  const saved = typeof shown === "object" ? shown : null;
  const custom = saved !== null || (customFromNever && shown === "never");
  const listValue = custom || typeof shown !== "string" ? "custom" : shown;
  const unit = saved?.unit ?? pendingUnit;

  function chooseTime(value: string) {
    setProblem(null);
    setDraft(null);
    if (value === "custom") {
      if (shown === "never") {
        setCustomFromNever(true);
        setPendingUnit(FIRST_CUSTOM_UNIT);
      } else if (typeof shown === "string") {
        void choose(TRASH_RETENTION_AS_CUSTOM[shown]);
      }
      return;
    }
    const named = TRASH_RETENTION_VALUES.find((name) => name === value);
    if (named === undefined) return;
    setCustomFromNever(false);
    void choose(named);
  }

  function chooseUnit(value: string) {
    const next = TRASH_RETENTION_UNITS.find((choice) => choice === value);
    if (next === undefined) return;
    setProblem(null);
    if (saved === null) {
      setPendingUnit(next);
      return;
    }
    if (next !== saved.unit) void choose({ amount: saved.amount, unit: next });
  }

  async function commit() {
    if (draft === null) return;
    const amount = parseAmount(draft, unit);
    if (typeof amount !== "number") {
      setProblem(amount.problem);
      return;
    }
    setProblem(null);
    const done = amount === saved?.amount || (await choose({ amount, unit }));
    if (!done) return;
    setDraft(null);
    setCustomFromNever(false);
  }

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      {shown === undefined ? (
        <SelectSkeleton className="w-56 max-w-full" />
      ) : (
        <div className="flex w-56 max-w-full flex-col gap-2">
          <Select value={listValue} disabled={disabled} onValueChange={chooseTime}>
            <SelectTrigger
              className="w-full"
              aria-labelledby={titleId}
              aria-describedby={describedBy}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TRASH_RETENTION_CHOICES.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {custom && (
            <div className="flex flex-wrap gap-2">
              <Input
                type="number"
                inputMode="numeric"
                step={1}
                value={draft ?? (saved ? String(saved.amount) : "")}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setProblem(null);
                }}
                onBlur={() => void commit()}
                onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                  if (event.key === "Enter") void commit();
                }}
                disabled={disabled}
                aria-label={CUSTOM_RETENTION_TEXT.amount}
                aria-describedby={describedBy}
                aria-invalid={problem !== null}
                className="min-w-0 flex-[1_1_5rem] text-right tabular-nums"
              />
              <Select value={unit} disabled={disabled} onValueChange={chooseUnit}>
                <SelectTrigger
                  className="min-w-0 flex-[2_1_7rem]"
                  aria-label={CUSTOM_RETENTION_TEXT.unit}
                  aria-describedby={describedBy}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRASH_RETENTION_UNIT_CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}
    </SettingsRow>
  );
}
