import { SETTING_TEXT } from "@nido/core/setting-choices";
import { Skeleton, Switch } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import type { SwitchSettingKey } from "./settings-categories";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

/**
 * Flipping the switch saves at once; the stream brings the value back. Until the first snapshot,
 * the switch's shape stands in for it.
 */
export function SwitchSetting({ settingKey }: { settingKey: SwitchSettingKey }) {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    settingKey,
    snapshot?.values[settingKey],
  );
  const { titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(block, error);
  const { title, description } = SETTING_TEXT[settingKey];

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      {shown === undefined ? (
        <Skeleton className="rounded-switch h-(--switch-height) w-(--switch-width)" />
      ) : (
        <Switch
          checked={shown}
          onCheckedChange={(checked) => void choose(checked)}
          disabled={block !== null}
          aria-labelledby={titleId}
          aria-describedby={describedBy}
        />
      )}
    </SettingsRow>
  );
}
