import { megabytes } from "@nido/chats/client";
import type { SpeechModel } from "@nido/chats/contract";
import {
  accuracyOf,
  errorRateOf,
  languageCount,
  SpeechModelIcons,
  speedWords,
} from "@nido/chats/screens";
import { Button } from "@nido/ui";

const sizeOf = ({ installedBytes, downloadBytes }: SpeechModel) =>
  megabytes(installedBytes ?? downloadBytes);

/** The icons and size below a speech model's name in Settings. */
export function SpeechModelFacts({ model }: { model: SpeechModel }) {
  return (
    <div className="nido-settings-description flex items-center gap-3">
      <SpeechModelIcons model={model} />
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
    rows.push(["Speed", `${seconds}s per sentence. ${speedWords[model.speed.kind].line}.`]);
  }
  if (accuracy !== null) rows.push(["Accuracy", `${accuracy} correct words in English tests`]);
  if (errorRate !== null) rows.push(["Error rate", errorRate]);
  rows.push(
    ["Size", sizeOf(model)],
    ["Memory", megabytes(model.memoryBytes)],
    [languageCount(model), model.languages.join(", ")],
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
