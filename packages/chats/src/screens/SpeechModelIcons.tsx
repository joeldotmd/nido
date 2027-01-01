import { UiIcon } from "@nido/ui";
import type { ReactNode } from "react";
import type { SpeechModel, SpeechSpeed } from "../contract";
import { accuracyOf, languageCount, speedWords } from "./speech-model-facts";

const needles: Record<SpeechSpeed["kind"], { angle: number; color: string }> = {
  live: { angle: 50, color: "text-status-success-foreground" },
  pauses: { angle: 0, color: "text-status-warning-foreground" },
  slow: { angle: -50, color: "text-destructive-text" },
};

/**
 * The needle points right for live, straight up for pauses, and left for slow.
 * The meter has no needle until the model's speed is known.
 */
export function SpeedMeter({ kind }: { kind: SpeechSpeed["kind"] | null }) {
  const { angle, color } = kind === null ? { angle: 0, color: "" } : needles[kind];
  return (
    <svg viewBox="0 0 24 24" className={`size-4 ${color}`} fill="none" aria-hidden>
      <path
        d="M5.2 18.5a9.5 9.5 0 1 1 13.6 0"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {kind === null ? null : (
        <path
          d="M12 13V6.8"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          transform={`rotate(${angle} 12 13)`}
        />
      )}
      <circle cx="12" cy="13" r="1.7" fill="currentColor" />
    </svg>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <span role="img" aria-label={name} className="inline-flex items-center gap-1">
      {children}
    </span>
  );
}

/**
 * Speed appears after the model first runs on this computer.
 * Accuracy appears only if the model has a published figure.
 */
export function SpeechModelIcons({ model }: { model: SpeechModel }) {
  const accuracy = accuracyOf(model);
  return (
    <>
      {model.speed ? (
        <Fact name={`Speed: ${speedWords[model.speed.kind].value}`}>
          <SpeedMeter kind={model.speed.kind} />
        </Fact>
      ) : null}
      {accuracy !== null ? (
        <Fact name={`Accuracy: ${accuracy}`}>
          <UiIcon icon="ui.chats.speech.accuracy" size={16} />
          {accuracy}
        </Fact>
      ) : null}
      <Fact name={languageCount(model)}>
        <UiIcon icon="ui.chats.speech.languages" size={16} />
        {model.languages.length}
      </Fact>
    </>
  );
}
