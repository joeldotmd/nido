import { useId, useState } from "react";
import { currentIconOverrides } from "@/components/icons/chosen-icons";
import {
  ICON_ROLE_GROUPS,
  ICON_ROLE_IDS,
  ICON_ROLES,
  type IconRoleId,
} from "@nido/core/icon-roles";
import { Button, UiIcon } from "@nido/ui";
import { saveIconOverride, SettingsSaveError } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { IconPicker } from "./IconPicker";
import { useSettingsBlockId } from "./settings-block-context";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";

/**
 * Icon overrides: every interface icon role, grouped as in the registry. Reset puts a customized
 * role back to its default for the current interface icon theme.
 */
export function IconRoleSettings({ labelledBy }: { labelledBy: string }) {
  const settings = useSettings();
  const { snapshot } = settings;
  const block = settingsSaveBlock(settings);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const blockId = useSettingsBlockId();
  // The banner explains a block, instead of an older failure.
  const shownError = block ? null : error;
  const overrides = currentIconOverrides(snapshot);

  async function reset(role: IconRoleId) {
    if (!snapshot) return;
    setError(null);
    // Each reset changes one entry, so resets of different roles don't wait for each other.
    try {
      const theme = snapshot.values["appearance.interfaceIconTheme"];
      await saveIconOverride({ theme, role, icon: null });
    } catch (saveError) {
      setError(
        saveError instanceof SettingsSaveError
          ? saveError.message
          : "Unable to reset the icon. Nothing was saved.",
      );
    }
  }

  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-describedby={block ? blockId : shownError ? errorId : undefined}
      className="space-y-6"
    >
      <SettingsMessage id={errorId} error={shownError} />
      {ICON_ROLE_GROUPS.map((group) => {
        const roles = ICON_ROLE_IDS.filter((role) => ICON_ROLES[role].group === group.id);
        const groupId = `${errorId}-${group.id}`;
        return (
          <section key={group.id} aria-labelledby={groupId}>
            <p id={groupId} className="text-ui-sm text-muted-foreground pb-1 font-medium">
              {group.label}
            </p>
            <ul className="divide-y">
              {roles.map((role) => {
                const definition = ICON_ROLES[role];
                const { title } = definition;
                const description =
                  "description" in definition ? definition.description : undefined;
                const customized = overrides[role] !== undefined;
                return (
                  <li key={role}>
                    <SettingsRow
                      media={<UiIcon icon={role} />}
                      title={title}
                      description={description}
                      className="py-(--settings-row-padding-y-compact)"
                    >
                      {customized && (
                        <>
                          <span className="nido-settings-meta text-muted-foreground">
                            Customized
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Reset ${title}`}
                            disabled={block !== null}
                            onClick={() => void reset(role)}
                          >
                            Reset
                          </Button>
                        </>
                      )}
                      <IconPicker role={role} disabled={block !== null} />
                    </SettingsRow>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
