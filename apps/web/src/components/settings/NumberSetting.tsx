import {
  isSourceLimitKey,
  SETTING_NUMBER_LIMITS,
  SETTING_TEXT,
  SETTING_UNITS,
  type NumberSettingKey,
  type SettingText,
  type SourceLimitKey,
} from "@nido/core/setting-choices";
import { useState, type KeyboardEvent } from "react";
import { Input } from "@nido/ui";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock, type SettingsSaveBlock } from "@/settings/settings-status";
import { NumberFieldSkeleton } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { parseNumberDraft } from "./source-limit-pair";
import { useSettingRow } from "./use-setting-row";
import {
  type SourceLimitPair,
  SourceLimitPairProvider,
  useSourceLimitPair,
} from "./use-source-limit-pair";

/** One number setting's field state: what's typed, why it can't be saved, and leaving it. */
type NumberFieldState = {
  draft: string | null;
  problem: string | null;
  type(text: string): void;
  commit(): void;
};

/** A setting with no rule shared with another field, such as `pages.warnAboveBlocks`. */
function useOwnNumberField(
  settingKey: NumberSettingKey,
  shown: number | undefined,
  choose: (value: number) => Promise<boolean>,
): NumberFieldState {
  const { snapshot } = useSettings();
  // What the user typed and hasn't saved yet; null shows the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function commit() {
    if (draft === null || saving || shown === undefined || !snapshot) return;
    const value = parseNumberDraft(settingKey, draft);
    if (typeof value !== "number") {
      setProblem(value.problem);
      return;
    }
    setProblem(null);
    if (value === shown) {
      setDraft(null);
      return;
    }
    setSaving(true);
    const saved = await choose(value);
    setSaving(false);
    // Once saved, the field shows the saved value; unless the user typed again meanwhile.
    if (saved) setDraft((current) => (current === draft ? null : current));
  }

  return {
    draft,
    problem,
    type(text) {
      setDraft(text);
      setProblem(null);
    },
    commit: () => void commit(),
  };
}

/** One of the two Source mode limits, whose state the pair shares (`useSourceLimitPair`). */
function sourceLimitField(settingKey: SourceLimitKey, pair: SourceLimitPair): NumberFieldState {
  return {
    draft: pair.drafts[settingKey] ?? null,
    problem: pair.problems[settingKey] ?? null,
    type: (text) => pair.type(settingKey, text),
    commit: () => void pair.commit(settingKey),
  };
}

/**
 * A number setting. It saves when the field loses focus or on Enter, never while the user types. A
 * value Core would refuse stays in the field with the reason under it and isn't sent; the last
 * valid value stays in use. The two Source mode limits are checked together (`commitSourceLimit`).
 * What was typed stays while it saves and after a failed save.
 */
export function NumberSetting({ settingKey }: { settingKey: NumberSettingKey }) {
  return isSourceLimitKey(settingKey) ? (
    <SourceLimitSetting settingKey={settingKey} />
  ) : (
    <OwnNumberSetting settingKey={settingKey} />
  );
}

/** A Source mode limit; shown alone (as in a story), it gets a pair of its own. */
function SourceLimitSetting({ settingKey }: { settingKey: SourceLimitKey }) {
  const pair = useSourceLimitPair();
  if (pair) return <SourceLimitField settingKey={settingKey} pair={pair} />;
  return (
    <SourceLimitPairProvider>
      <SourceLimitSetting settingKey={settingKey} />
    </SourceLimitPairProvider>
  );
}

function SourceLimitField({
  settingKey,
  pair,
}: {
  settingKey: SourceLimitKey;
  pair: SourceLimitPair;
}) {
  const block = settingsSaveBlock(useSettings());
  const field = sourceLimitField(settingKey, pair);
  return (
    <NumberSettingRow
      settingKey={settingKey}
      shown={pair.values?.[settingKey]}
      block={block}
      error={null}
      field={field}
    />
  );
}

function OwnNumberSetting({ settingKey }: { settingKey: NumberSettingKey }) {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    settingKey,
    snapshot?.values[settingKey],
  );
  const field = useOwnNumberField(settingKey, shown, choose);
  return (
    <NumberSettingRow
      settingKey={settingKey}
      shown={shown}
      block={block}
      error={error}
      field={field}
    />
  );
}

function NumberSettingRow({
  settingKey,
  shown,
  block,
  error,
  field,
}: {
  settingKey: NumberSettingKey;
  shown: number | undefined;
  block: SettingsSaveBlock | null;
  error: string | null;
  field: NumberFieldState;
}) {
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    field.problem ?? error,
  );
  const unitId = `${id}-unit`;
  const noteId = `${id}-note`;
  const text: SettingText = SETTING_TEXT[settingKey];
  const { title, description, note } = text;
  const unit = SETTING_UNITS[settingKey];
  const { min, minAllowed, integer } = SETTING_NUMBER_LIMITS[settingKey];

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") field.commit();
  }

  return (
    <SettingsRow
      title={title}
      description={description}
      titleId={titleId}
      descriptionId={descriptionId}
      note={
        note && (
          <p id={noteId} className="nido-settings-note mt-1">
            {note}
          </p>
        )
      }
      footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
    >
      {/* On a narrow page the field gives up width before the unit wraps or clips. */}
      <span className="flex min-w-0 items-center gap-2">
        {shown === undefined ? (
          <NumberFieldSkeleton className="w-24 min-w-14 shrink" />
        ) : (
          <Input
            type="number"
            inputMode={integer ? "numeric" : "decimal"}
            // A minimum the value must stay above isn't a `min`, which would let the spinner offer it.
            min={minAllowed ? min : undefined}
            step={integer ? 1 : "any"}
            value={field.draft ?? String(shown)}
            onChange={(event) => field.type(event.target.value)}
            onBlur={field.commit}
            onKeyDown={onKeyDown}
            disabled={block !== null}
            aria-labelledby={titleId}
            aria-describedby={[unitId, describedBy, note && noteId].filter(Boolean).join(" ")}
            aria-invalid={field.problem !== null || error !== null}
            className="w-24 min-w-14 shrink text-right tabular-nums"
          />
        )}
        <span id={unitId} className="nido-settings-meta text-muted-foreground">
          {unit}
        </span>
      </span>
    </SettingsRow>
  );
}
