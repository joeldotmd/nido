import {
  CUSTOM_ZOOM_TEXT,
  customZoomProblem,
  OPENING_ZOOM_BY_TYPE,
  OPENING_ZOOM_TYPES,
  OPENING_ZOOM_VALUES,
  PDF_OPENING_ZOOM_VALUES,
  PREVIEW_CONTROL_TYPE_LABELS,
  SETTING_TEXT,
} from "@nido/core/setting-choices";
import type { NidoSettings } from "@nido/core/settings-contract";
import { useState, type KeyboardEvent } from "react";
import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { SelectSkeleton } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

type OpeningZoom = NidoSettings["preview.openingZoom"];
type ZoomType = keyof OpeningZoom;

/** Each file type in a sentence. */
const TYPE_NAMES: Record<ZoomType, string> = {
  image: "images",
  svg: "SVGs",
  pdf: "PDFs",
  video: "videos",
};

/** Custom starts at 100%, one image pixel per screen pixel, until the user types another. */
const FIRST_CUSTOM_ZOOM = 100;

/**
 * `current` with `type` opening at `zoom`. A percent must already be checked against the type's
 * range. Returns null for a mode that type doesn't have.
 */
function withZoom(current: OpeningZoom, type: ZoomType, zoom: string | number): OpeningZoom | null {
  if (type === "pdf") {
    const pdf = typeof zoom === "number" ? zoom : PDF_OPENING_ZOOM_VALUES.find((v) => v === zoom);
    return pdf === undefined ? null : { ...current, pdf };
  }
  const value = typeof zoom === "number" ? zoom : OPENING_ZOOM_VALUES.find((v) => v === zoom);
  return value === undefined ? null : { ...current, [type]: value };
}

/** A Custom zoom field's text as a percent for `type`, or what to enter instead. */
function parseZoomDraft(draft: string, type: ZoomType): number | { problem: string } {
  const text = draft.trim();
  const value = Number(text);
  if (text !== "" && customZoomProblem(value, type) === null) return value;
  const { min, max } = OPENING_ZOOM_BY_TYPE[type].limits;
  return { problem: `For ${TYPE_NAMES[type]}, enter a number from ${min} to ${max}.` };
}

/**
 * Choosing Custom saves 100% at once and shows a percent field, which saves when it loses focus or
 * on Enter. A percent outside the zoom range isn't sent, and the message under the row names its type.
 */
export function OpeningZoomSetting() {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    "preview.openingZoom",
    snapshot?.values["preview.openingZoom"],
  );
  const [drafts, setDrafts] = useState<Partial<Record<ZoomType, string>>>({});
  const [problems, setProblems] = useState<Partial<Record<ZoomType, string>>>({});
  const corrections = OPENING_ZOOM_TYPES.flatMap((type) => problems[type] ?? []);
  const problem = corrections.length > 0 ? ["Invalid zoom.", ...corrections].join("\n") : null;
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    error,
  );
  const problemId = `${id}-problem`;
  const shownProblem = block ? null : problem;
  const { title, description } = SETTING_TEXT["preview.openingZoom"];

  const setProblem = (type: ZoomType, text?: string) =>
    setProblems((current) => ({ ...current, [type]: text }));

  function save(current: OpeningZoom, type: ZoomType, zoom: string | number) {
    const next = withZoom(current, type, zoom);
    return next ? choose(next) : Promise.resolve(false);
  }

  function chooseMode(current: OpeningZoom, type: ZoomType, mode: string) {
    setProblem(type);
    if (mode === "custom") {
      if (typeof current[type] !== "number") void save(current, type, FIRST_CUSTOM_ZOOM);
      return;
    }
    void save(current, type, mode);
  }

  async function commit(current: OpeningZoom, type: ZoomType) {
    const draft = drafts[type];
    if (draft === undefined) return;
    const value = parseZoomDraft(draft, type);
    if (typeof value !== "number") {
      setProblem(type, value.problem);
      return;
    }
    setProblem(type);
    const saved = value === current[type] || (await save(current, type, value));
    if (!saved) return;
    setDrafts((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
  }

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      footer={
        (shownProblem || shownError) && (
          <div className="space-y-2">
            <SettingsMessage id={problemId} error={shownProblem} />
            <SettingsMessage id={errorId} error={shownError} />
          </div>
        )
      }
    >
      <div className="grid grid-cols-[auto_auto] items-center justify-end gap-x-3 gap-y-2">
        {OPENING_ZOOM_TYPES.map((type) => {
          const labelId = `${id}-${type}`;
          const value = shown?.[type];
          const custom = typeof value === "number";
          // A failed save describes every type's controls, a wrong zoom only its own.
          const describes =
            shownProblem && problems[type] ? `${describedBy} ${problemId}` : describedBy;
          return (
            <div key={type} className="contents">
              <span id={labelId} className="nido-settings-meta text-right">
                {PREVIEW_CONTROL_TYPE_LABELS[type]}
              </span>
              {shown === undefined || value === undefined ? (
                <SelectSkeleton className="min-w-40" />
              ) : (
                <span className="flex flex-wrap items-center justify-end gap-2">
                  <Select
                    value={custom ? "custom" : value}
                    disabled={block !== null}
                    onValueChange={(mode) => chooseMode(shown, type, mode)}
                  >
                    <SelectTrigger
                      className="min-w-40"
                      aria-labelledby={`${titleId} ${labelId}`}
                      aria-describedby={describes}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {OPENING_ZOOM_BY_TYPE[type].choices.map((choice) => (
                        <SelectItem key={choice.value} value={choice.value}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {custom && (
                    <span className="flex items-center gap-2">
                      <Input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={drafts[type] ?? String(value)}
                        onChange={(event) => {
                          const text = event.target.value;
                          setDrafts((current) => ({ ...current, [type]: text }));
                          setProblem(type);
                        }}
                        onBlur={() => void commit(shown, type)}
                        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                          if (event.key === "Enter") void commit(shown, type);
                        }}
                        disabled={block !== null}
                        aria-label={`${CUSTOM_ZOOM_TEXT.label}, ${PREVIEW_CONTROL_TYPE_LABELS[type]}`}
                        aria-describedby={describes}
                        aria-invalid={problems[type] !== undefined}
                        className="w-20 text-right tabular-nums"
                      />
                      <span className="nido-settings-meta text-muted-foreground">
                        {CUSTOM_ZOOM_TEXT.unit}
                      </span>
                    </span>
                  )}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </SettingsRow>
  );
}
