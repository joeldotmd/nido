import { megabytes } from "@nido/chats/client";
import type { SpeechModel, SpeechSpeed } from "@nido/chats/contract";
import { accuracyOf, errorRateOf } from "@nido/chats/screens";
import { Button, Tooltip, TooltipContent, TooltipTrigger, UiIcon } from "@nido/ui";
import type { ReactNode } from "react";

const speedWords: Record<SpeechSpeed["kind"], string> = {
  live: "Shows words while you speak",
  pauses: "Shows words at each pause",
  slow: "Slower than speech",
};
const needles: Record<SpeechSpeed["kind"], { angle: number; color: string }> = {
  live: { angle: 50, color: "text-status-success-foreground" },
  pauses: { angle: 0, color: "text-status-warning-foreground" },
  slow: { angle: -50, color: "text-destructive-text" },
};

/**
 * The needle points right for live, straight up for pauses, and left for slow.
 * The tooltip explains the speed in words.
 */
function SpeedMeter({ kind }: { kind: SpeechSpeed["kind"] }) {
  const { angle, color } = needles[kind];
  return (
    <svg viewBox="0 0 24 24" className={`size-4 ${color}`} fill="none" aria-hidden>
      <path
        d="M5.2 18.5a9.5 9.5 0 1 1 13.6 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M12 13V6.8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        transform={`rotate(${angle} 12 13)`}
      />
      <circle cx="12" cy="13" r="1.7" fill="currentColor" />
    </svg>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={name} className="inline-flex items-center gap-1">
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">{name}</TooltipContent>
    </Tooltip>
  );
}

const languagesOf = ({ languages }: SpeechModel) =>
  languages.length === 1 ? "1 language" : `${languages.length} languages`;
const sizeOf = ({ installedBytes, downloadBytes }: SpeechModel) =>
  megabytes(installedBytes ?? downloadBytes);

/** Tooltips explain the icons in the model list. */
export function SpeechModelFacts({ model }: { model: SpeechModel }) {
  const accuracy = accuracyOf(model);
  return (
    <div className="nido-settings-description flex items-center gap-3">
      {model.speed ? (
        <Fact name={`Speed: ${speedWords[model.speed.kind].toLowerCase()}`}>
          <SpeedMeter kind={model.speed.kind} />
        </Fact>
      ) : null}
      {accuracy !== null ? (
        <Fact name={`Accuracy: ${accuracy}`}>
          <UiIcon icon="ui.chats.speech.accuracy" size={16} />
          {accuracy}
        </Fact>
      ) : null}
      <Fact name={languagesOf(model)}>
        <UiIcon icon="ui.chats.speech.languages" size={16} />
        {model.languages.length}
      </Fact>
      <span>{sizeOf(model)}</span>
    </div>
  );
}

/** Details add the error rate when available, plus memory use, languages, maker, and license. */
export function SpeechModelDetails({
  model,
  onRemove,
}: {
  model: SpeechModel;
  /** Pass null to hide Remove. */
  onRemove: (() => void) | null;
}) {
  const accuracy = accuracyOf(model);
  const errorRate = errorRateOf(model);
  const rows: [string, string][] = [];
  if (model.speed) {
    const seconds = (model.speed.sentenceMs / 1_000).toFixed(1);
    rows.push(["Speed", `${seconds}s per sentence. ${speedWords[model.speed.kind]}.`]);
  }
  if (accuracy !== null) rows.push(["Accuracy", `${accuracy} correct words in English tests`]);
  if (errorRate !== null) rows.push(["Error rate", errorRate]);
  rows.push(
    ["Size", sizeOf(model)],
    ["Memory", megabytes(model.memoryBytes)],
    [languagesOf(model), model.languages.join(", ")],
    ["Maker", model.maker],
    ["License", model.license],
  );
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <p className="text-ui-base font-medium">{model.name}</p>
        {onRemove ? (
          <Button
            variant="destructive"
            size="sm"
            className="bg-(--destructive-tint) hover:bg-(--destructive-tint-hover) dark:bg-(--destructive-tint) dark:hover:bg-(--destructive-tint-hover)"
            onClick={onRemove}
          >
            Remove
          </Button>
        ) : null}
      </div>
      <dl className="text-ui-sm grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground whitespace-nowrap">{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
