import {
  SORT_ORDER_CHOICES,
  SORT_ORDER_FIELD_TEXT,
  sortDirectionChoices,
  type SettingChoices,
  type SettingText,
} from "@nido/core/setting-choices";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import type { SettingsSaveBlock } from "@/settings/settings-status";
import type { SortOrderSettingKey } from "./settings-categories";
import { SelectSkeleton } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { type SortOrderField, type SortOrderValue, withSortOrderField } from "./sort-order-edit";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

const FIELDS: readonly SortOrderField[] = ["by", "direction", "folders"];

/** The value of one part of a sort order; the Pages list's has no Folders part. */
function fieldValue(order: SortOrderValue, field: SortOrderField): string {
  if (field === "by") return order.by;
  if (field === "direction") return order.direction;
  return "folders" in order ? order.folders : "";
}

/**
 * The Order labels follow Sort by ("A to Z" for Name, "Newest first" for Date modified). A choice
 * saves the whole order at once, and a failed save shows its reason under the row that was changed.
 */
export function SortOrderSetting({ settingKey }: { settingKey: SortOrderSettingKey }) {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    settingKey,
    snapshot?.values[settingKey],
  );
  // The part chosen last, whose row shows why its save failed.
  const [chosen, setChosen] = useState<SortOrderField | null>(null);
  const texts: Partial<Record<SortOrderField, SettingText>> = SORT_ORDER_FIELD_TEXT[settingKey];

  return FIELDS.map((field) => {
    const text = texts[field];
    if (!text) return null;
    return (
      <SortOrderRow
        key={field}
        text={text}
        value={shown && fieldValue(shown, field)}
        choices={
          field === "direction"
            ? sortDirectionChoices(shown?.by ?? SORT_ORDER_CHOICES.by[0].value)
            : SORT_ORDER_CHOICES[field]
        }
        block={block}
        error={chosen === field ? error : null}
        onChoose={(value) => {
          if (!shown) return;
          const next = withSortOrderField(shown, field, value);
          if (!next) return;
          setChosen(field);
          void choose(next);
        }}
      />
    );
  });
}

function SortOrderRow({
  text,
  value,
  choices,
  block,
  error,
  onChoose,
}: {
  text: SettingText;
  /** Undefined before the first snapshot. */
  value: string | undefined;
  choices: SettingChoices;
  block: SettingsSaveBlock | null;
  error: string | null;
  onChoose(value: string): void;
}) {
  const { titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(block, error);
  return (
    <SettingsRow
      title={text.title}
      description={text.description}
      titleId={titleId}
      descriptionId={descriptionId}
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      {value === undefined ? (
        <SelectSkeleton className="min-w-56" />
      ) : (
        <Select value={value} disabled={block !== null} onValueChange={onChoose}>
          <SelectTrigger
            className="min-w-56"
            aria-labelledby={titleId}
            aria-describedby={describedBy}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </SettingsRow>
  );
}
