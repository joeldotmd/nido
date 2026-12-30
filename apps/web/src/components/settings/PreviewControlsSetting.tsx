import {
  AUDIO_CONTROL_IDS,
  IMAGE_CONTROL_IDS,
  PDF_CONTROL_IDS,
  PREVIEW_CONTROL_TYPE_LABELS,
  PREVIEW_CONTROL_TYPES,
  PREVIEW_CONTROLS_CHECKLISTS,
  SETTING_TEXT,
  VIDEO_CONTROL_IDS,
} from "@nido/core/setting-choices";
import type { NidoSettings } from "@nido/core/settings-contract";
import { Label, Skeleton, Checkbox } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { notReady } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

type Controls = NidoSettings["preview.controls"];
type ControlType = keyof Controls;

/** `current` with `type` showing the buttons in `chosen`, in toolbar order. */
function withControls(current: Controls, type: ControlType, chosen: readonly string[]): Controls {
  if (type === "pdf")
    return { ...current, pdf: PDF_CONTROL_IDS.filter((id) => chosen.includes(id)) };
  if (type === "video")
    return { ...current, video: VIDEO_CONTROL_IDS.filter((id) => chosen.includes(id)) };
  if (type === "audio")
    return { ...current, audio: AUDIO_CONTROL_IDS.filter((id) => chosen.includes(id)) };
  return { ...current, [type]: IMAGE_CONTROL_IDS.filter((id) => chosen.includes(id)) };
}

/**
 * The buttons a type always shows are checked and can't be unchecked. Checking or unchecking
 * another saves that type's list at once, in toolbar order.
 */
export function PreviewControlsSetting() {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    "preview.controls",
    snapshot?.values["preview.controls"],
  );
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    error,
  );
  const { title, description, note } = SETTING_TEXT["preview.controls"];
  const noteId = `${id}-note`;

  function toggle(current: Controls, type: ControlType, control: string, checked: boolean) {
    const shownIds: readonly string[] = current[type];
    const chosen = PREVIEW_CONTROLS_CHECKLISTS[type].optional
      .map((choice) => choice.value)
      .filter((value) => (value === control ? checked : shownIds.includes(value)));
    void choose(withControls(current, type, chosen));
  }

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      note={
        <p id={noteId} className="nido-settings-note mt-1">
          {note}
        </p>
      }
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      <div
        {...(shown === undefined ? notReady : {})}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={`${describedBy} ${noteId}`}
        className="flex flex-wrap gap-x-10 gap-y-4"
      >
        {PREVIEW_CONTROL_TYPES.map((type) => {
          const { required, optional } = PREVIEW_CONTROLS_CHECKLISTS[type];
          const shownIds: readonly string[] | undefined = shown?.[type];
          return (
            <fieldset key={type} className="min-w-40 space-y-2">
              <legend className="nido-settings-row-title mb-2">
                {PREVIEW_CONTROL_TYPE_LABELS[type]}
              </legend>
              {required.map((label) => (
                <ChecklistItem key={label} id={`${id}-${type}-${label}`} label={label} checked />
              ))}
              {optional.map(({ value, label }) => (
                <ChecklistItem
                  key={value}
                  id={`${id}-${type}-${value}`}
                  label={label}
                  checked={shownIds?.includes(value)}
                  onCheckedChange={(checked) => shown && toggle(shown, type, value, checked)}
                  disabled={block !== null}
                />
              ))}
            </fieldset>
          );
        })}
      </div>
    </SettingsRow>
  );
}

/** One button in a checklist; without `onCheckedChange` it always shows, so it's locked. */
function ChecklistItem({
  id,
  label,
  checked,
  onCheckedChange,
  disabled = false,
}: {
  id: string;
  label: string;
  /**
   * Until the first settings snapshot arrives, `undefined` shows a placeholder. A value of `false`
   * shows an unchecked box.
   */
  checked: boolean | undefined;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      {checked === undefined ? (
        <Skeleton className="rounded-checkbox size-(--check-size) shrink-0" />
      ) : (
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled || !onCheckedChange}
          onCheckedChange={(state) => onCheckedChange?.(state === true)}
        />
      )}
      <Label htmlFor={id} className="font-normal">
        {label}
      </Label>
    </div>
  );
}
