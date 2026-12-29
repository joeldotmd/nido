import { SETTING_CHOICES, SETTING_TEXT, STYLE_TEMPLATE_BASED_ON } from "@nido/core/setting-choices";
import type { StyleTemplateId } from "@nido/core/settings-contract";
import { defaultSize, sizeAttribute, styleTemplateAttribute } from "@nido/ui/style-templates";
import { Button, Input, RadioGroup, RadioGroupItem } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { SettingsMessage } from "./SettingsMessage";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

const choices = SETTING_CHOICES["appearance.styleTemplate"];

/**
 * Real components drawn in the template's own values, since the template's attribute is on the
 * picture itself. Only the chosen template's picture follows Size; the others stay at Normal.
 * Nothing in it can be focused or clicked, and screen readers skip it.
 */
function TemplatePicture({ template, chosen }: { template: StyleTemplateId; chosen: boolean }) {
  return (
    <div
      {...{ [styleTemplateAttribute]: template }}
      {...(chosen ? {} : { [sizeAttribute]: defaultSize })}
      inert
      aria-hidden
      className="bg-background rounded-choice-preview pointer-events-none flex flex-col gap-2 p-3"
    >
      <div className="flex items-center gap-2">
        <Button size="sm" tabIndex={-1}>
          Save
        </Button>
        <Button size="sm" variant="outline" tabIndex={-1}>
          Cancel
        </Button>
      </div>
      <Input placeholder="Search" readOnly tabIndex={-1} />
    </div>
  );
}

/**
 * One card per template in a radio group, with its Nido name and the shadcn style it's based on. A
 * choice is saved to settings.json at once; the stream brings it back.
 */
export function StyleTemplateSetting() {
  const { snapshot } = useSettings();
  const fileValue = snapshot?.values["appearance.styleTemplate"];
  const current = choices.find((choice) => choice.value === fileValue)?.value ?? choices[0].value;
  const { shown, choose, block, error } = useSettingChoice("appearance.styleTemplate", current);
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    error,
  );
  const { title, description } = SETTING_TEXT["appearance.styleTemplate"];
  const disabled = block !== null;

  function chooseValue(value: unknown) {
    const choice = choices.find((candidate) => candidate.value === value);
    if (choice) void choose(choice.value);
  }

  return (
    <div className="@container py-(--settings-row-padding-y)">
      <p id={titleId} className="nido-settings-row-title">
        {title}
      </p>
      <p id={descriptionId} className="nido-settings-description">
        {description}
      </p>
      <RadioGroup
        value={shown}
        onValueChange={chooseValue}
        disabled={disabled}
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        className="mt-3 grid grid-cols-2 gap-3 @lg:grid-cols-3"
      >
        {choices.map((choice) => {
          const itemId = `${id}-${choice.value}`;
          return (
            <label
              key={choice.value}
              htmlFor={itemId}
              className="rounded-choice-card has-data-checked:border-ring has-data-checked:ring-ring/30 flex flex-col items-stretch gap-2 border p-2 has-disabled:cursor-not-allowed has-disabled:opacity-50 has-data-checked:ring-(length:--focus-ring-width)"
            >
              <TemplatePicture template={choice.value} chosen={choice.value === shown} />
              <span className="flex items-center gap-2 px-1 pb-1">
                <RadioGroupItem
                  value={choice.value}
                  id={itemId}
                  aria-labelledby={`${itemId}-name`}
                  aria-describedby={`${itemId}-based-on`}
                />
                <span id={`${itemId}-name`} className="text-ui-sm">
                  {choice.label}
                </span>
              </span>
              <span id={`${itemId}-based-on`} className="nido-settings-note px-1 pb-1">
                {STYLE_TEMPLATE_BASED_ON[choice.value]}
              </span>
            </label>
          );
        })}
      </RadioGroup>
      {shownError && <SettingsMessage id={errorId} error={shownError} />}
    </div>
  );
}
