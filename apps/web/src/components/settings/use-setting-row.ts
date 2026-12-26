import { useId } from "react";
import type { SettingsSaveBlock } from "@/settings/settings-status";
import { useSettingsBlockId } from "./settings-block-context";

/**
 * Ids for one setting's row, so its control is named by the row title and described by its
 * description, then by why saving is blocked or by the control's own `error`. While saving is
 * blocked the window's banner explains it, so `shownError` hides the control's older failure.
 * `described` is false for a row with no description line.
 */
export function useSettingRow(
  block: SettingsSaveBlock | null,
  error: string | null,
  described = true,
) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const blockId = useSettingsBlockId();
  const shownError = block ? null : error;
  const describedBy = [
    described ? descriptionId : undefined,
    block ? blockId : shownError ? errorId : undefined,
  ]
    .filter(Boolean)
    .join(" ");
  return { id, titleId, descriptionId, errorId, shownError, describedBy };
}
