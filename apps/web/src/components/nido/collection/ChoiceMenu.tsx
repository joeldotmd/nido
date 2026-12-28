import type { FieldChoice, FieldType, StatusGroup } from "@nido/core/fields-contract";
import { UiIcon } from "@nido/ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CHOICE_COLORS } from "./choice-colors";
import { STATUS_GROUPS } from "./choice-rows";

/** What a choice's menu changes. Gray is saved as no color. */
export type ChoiceChange = { color: string | null } | { group: StatusGroup };

/** A choice's own settings: its color, and a status's group. */
export function ChoiceMenu({
  choice,
  type,
  onChange,
}: {
  choice: FieldChoice;
  type: FieldType;
  onChange(change: ChoiceChange): void;
}) {
  return (
    <>
      {type === "status" ? (
        <Settings label="Group" className="border-border mb-1 border-b pb-1">
          {STATUS_GROUPS.map(({ group, label }) => (
            <Setting
              key={group}
              label={label}
              current={choice.group === group}
              onPick={() => onChange({ group })}
            />
          ))}
        </Settings>
      ) : null}
      <Settings label="Color">
        {[...CHOICE_COLORS].map(([color, { label, tint }]) => (
          <Setting
            key={color}
            label={label}
            current={(choice.color ?? "gray") === color}
            onPick={() => onChange({ color: color === "gray" ? null : color })}
          >
            <span
              aria-hidden="true"
              className={cn(
                "rounded-checkbox text-ui-xs flex size-5 shrink-0 items-center justify-center font-semibold",
                tint,
              )}
            >
              A
            </span>
          </Setting>
        ))}
      </Settings>
    </>
  );
}

function Settings({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="group" aria-label={label} className={className}>
      <p aria-hidden="true" className="text-muted-foreground text-ui-sm px-3 pt-2 pb-1">
        {label}
      </p>
      {children}
    </div>
  );
}

function Setting({
  label,
  current,
  onPick,
  children,
}: {
  label: string;
  current: boolean;
  onPick(): void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={current}
      className="text-menu rounded-menu-item hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent flex min-h-8 w-full items-center gap-2.5 px-3 text-left outline-none max-sm:min-h-11"
      onClick={onPick}
    >
      {children}
      {label}
      {current ? (
        <span className="ml-auto flex">
          <UiIcon icon="ui.menu.checked" size={16} />
        </span>
      ) : null}
    </button>
  );
}
