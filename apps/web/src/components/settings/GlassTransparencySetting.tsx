import { SETTING_TEXT } from "@nido/core/setting-choices";
import { Skeleton, Slider } from "@nido/ui";
import { useState } from "react";
import { useSettings } from "@/settings/settings-context";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

/** The setting goes from 0% to 30% in steps of 5, as its schema in `settings-keys.ts` allows. */
const STEP = 5;
const LAST_STEP = 6;

/**
 * How see-through glass is, with the percent beside the slider. Dragging previews the percent;
 * releasing the thumb or pressing an arrow key saves it. It isn't shown while Surface style is
 * Solid, which has no glass. The saved value stays.
 */
export function GlassTransparencySetting() {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    "appearance.glassTransparency",
    snapshot?.values["appearance.glassTransparency"],
  );
  const { titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(block, error);
  const [dragged, setDragged] = useState<number | null>(null);
  const { title, description } = SETTING_TEXT["appearance.glassTransparency"];
  const solid = snapshot?.values["appearance.surfaceStyle"] === "solid";
  // A slider that turns off or disappears during a drag never reports the release.
  if (dragged !== null && (block !== null || solid)) setDragged(null);
  if (solid) return null;
  const percent = dragged ?? shown;

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      {percent === undefined ? (
        <Skeleton className="rounded-round h-8 w-56" />
      ) : (
        // On a phone it asks for the whole screen's width, which the row limits to its own.
        <div className="flex w-64 min-w-0 items-center gap-3 max-sm:w-screen">
          <Slider
            className="min-w-0 flex-1"
            aria-labelledby={titleId}
            aria-describedby={describedBy}
            disabled={block !== null}
            max={LAST_STEP}
            value={percent / STEP}
            valueText={(step) => `${step * STEP}%`}
            onValueChange={(step) => setDragged(step * STEP)}
            onValueCommitted={(step) => {
              // Clear the preview so a failed save can restore the saved percent.
              setDragged(null);
              if (step * STEP !== shown) void choose(step * STEP);
            }}
          />
          {/* A fixed width, so the slider keeps its size between 0% and 30%. The slider already
              tells screen readers the percent. */}
          <span aria-hidden className="text-ui-sm w-10 shrink-0 text-right tabular-nums">
            {percent}%
          </span>
        </div>
      )}
    </SettingsRow>
  );
}
