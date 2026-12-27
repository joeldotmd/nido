import { cn, Slider } from "@nido/ui";
import { useState } from "react";
import type { AgentModel } from "../contract";

/**
 * Dragging previews each level in the order the agent lists them. Releasing the thumb or
 * pressing an arrow key selects a level.
 * Use the model ID as `key` so a new model never inherits the previous model's slider position.
 */
export function EffortSlider({
  efforts,
  effort,
  labelledBy,
  onChange,
}: {
  efforts: NonNullable<AgentModel["efforts"]>;
  /** The ID of the level the next message uses. */
  effort: string;
  labelledBy: string;
  onChange(effort: string): void;
}) {
  // Ignore the drag preview if the selected level has changed since the drag began.
  const [moved, setMoved] = useState<{ from: string; to: number } | null>(null);
  const chosen = efforts.findIndex(({ id }) => id === effort);
  const at = moved !== null && moved.from === effort ? moved.to : chosen;
  return (
    <div className="flex flex-col gap-1.5 px-2 pb-2">
      <Slider
        aria-labelledby={labelledBy}
        max={efforts.length - 1}
        value={at}
        valueText={(step) => efforts[step]?.name ?? ""}
        onValueChange={(to) => setMoved({ from: effort, to })}
        onValueCommitted={(to) => {
          // Clear the preview so a failed save can restore the previous level.
          setMoved(null);
          const level = efforts[to];
          if (level && level.id !== effort) onChange(level.id);
        }}
      />
      <div aria-hidden className="text-menu-sm text-muted-foreground flex justify-between gap-1">
        {efforts.map(({ id, name }, step) => (
          <span key={id} className={cn(step === at && "text-foreground font-medium")}>
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}
