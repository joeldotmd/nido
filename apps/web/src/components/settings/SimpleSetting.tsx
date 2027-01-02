import type { NidoSettings } from "@nido/core/settings-contract";
import {
  SETTING_CHOICES,
  SETTING_TEXT,
  type SettingChoices,
  type SettingText,
  type SimpleSettingKey,
} from "@nido/core/setting-choices";
import type { ComponentType, ReactElement } from "react";
import {
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

type Value = NidoSettings[SimpleSettingKey];

/**
 * A setting with a fixed list of values, drawn as a row with Core's title and description
 * (`SETTING_TEXT`) and its choices from `SETTING_CHOICES`: radios for two or three choices, a
 * dropdown otherwise. A choice is saved to settings.json at once; the stream
 * brings it back. Core's `note`, if any, shows under the description, with `NoteAction` beside it.
 */
export function SimpleSetting({
  settingKey,
  NoteAction,
}: {
  settingKey: SimpleSettingKey;
  NoteAction?: ComponentType;
}) {
  const { snapshot } = useSettings();
  const choices: SettingChoices<Value> = SETTING_CHOICES[settingKey];
  // Core resolves each value to one of the choices. Before the first snapshot the first choice
  // shows while the controls wait.
  const fileValue = snapshot?.values[settingKey];
  const current = choices.find((choice) => choice.value === fileValue)?.value ?? choices[0].value;
  const { shown, choose, block, error } = useSettingChoice<SimpleSettingKey>(settingKey, current);
  const text: SettingText = SETTING_TEXT[settingKey];
  const { title, description, note } = text;
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    error,
    description !== undefined,
  );
  const noteId = `${id}-note`;
  const disabled = block !== null;
  const describedByAll = [describedBy, note ? noteId : ""].filter(Boolean).join(" ") || undefined;

  function chooseValue(value: string) {
    const choice = choices.find((candidate) => candidate.value === value);
    if (choice) void choose(choice.value);
  }

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      note={
        note && (
          // On desktop, limit the note's width only when it shares the row with a button.
          <div className="group/note mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p id={noteId} className="nido-settings-note sm:group-has-[button]/note:max-w-72">
              {note}
            </p>
            {NoteAction && <NoteAction />}
          </div>
        )
      }
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      {choices.length >= 2 && choices.length <= 3 ? (
        <RadioGroup
          value={shown}
          onValueChange={chooseValue}
          disabled={disabled}
          aria-labelledby={titleId}
          aria-describedby={describedByAll}
          className="flex flex-wrap gap-x-6 gap-y-2"
        >
          {choices.map((choice) => (
            <ChoiceTooltip key={choice.value} description={choice.description}>
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  value={choice.value}
                  id={`${id}-${choice.value}`}
                  aria-describedby={choice.description && `${id}-${choice.value}-description`}
                />
                <Label htmlFor={`${id}-${choice.value}`} className="font-normal">
                  {choice.label}
                </Label>
                {/* Screen readers get the tooltip's words whether or not it's open. */}
                {choice.description && (
                  <span id={`${id}-${choice.value}-description`} hidden>
                    {choice.description}
                  </span>
                )}
              </div>
            </ChoiceTooltip>
          ))}
        </RadioGroup>
      ) : (
        <Select value={shown} disabled={disabled} onValueChange={chooseValue}>
          <SelectTrigger
            className="min-w-56"
            aria-labelledby={titleId}
            aria-describedby={describedByAll}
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

/** Shows a choice's description on hover and keyboard focus, and when a finger picks the choice. */
function ChoiceTooltip({
  description,
  children,
}: {
  description: string | undefined;
  children: ReactElement;
}) {
  if (description === undefined) return children;
  return (
    <Tooltip>
      {/* The radio has the description already. */}
      <TooltipTrigger asChild tapOpens tapClicks aria-describedby={undefined}>
        {children}
      </TooltipTrigger>
      <TooltipContent sideOffset={7}>{description}</TooltipContent>
    </Tooltip>
  );
}
