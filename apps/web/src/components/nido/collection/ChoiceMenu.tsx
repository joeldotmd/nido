import type { FieldChoice, FieldType, StatusGroup } from "@nido/core/fields-contract";
import { UiIcon } from "@nido/ui";
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { PropertyInput } from "../properties/PropertyInput";
import { useNameEdit } from "../properties/use-name-edit";
import { CHOICE_COLORS } from "./choice-colors";
import { STATUS_GROUPS } from "./choice-rows";
import type { SaveResult } from "./use-item-saves";

/** What a choice's menu changes. Gray is saved as no color. */
export type ChoiceChange = { color: string | null } | { group: StatusGroup };

/** What a choice's menu can do to it. */
export type ChoiceActions = {
  onChange(choice: string, change: ChoiceChange): void;
  /** `left` tells whether the name field was left by now, so it can't show an error. */
  onRename(choice: string, to: string, left: () => boolean): Promise<SaveResult>;
  onDelete(choice: string): void;
};

/** A choice's name, its color, a status's group, and Delete. */
export function ChoiceMenu({
  choice,
  type,
  focusName = false,
  actions,
  escaped,
  onEscape,
  onClose,
}: {
  choice: FieldChoice;
  type: FieldType;
  /** Skip autofocus on phones so the keyboard doesn't cover the menu. */
  focusName?: boolean;
  actions: ChoiceActions;
  /** Set when Escape closes the menu: the typed name isn't saved. */
  escaped: RefObject<boolean>;
  onEscape(): void;
  /** Return to the choices after pressing Enter or choosing Delete. */
  onClose(): void;
}) {
  const { name } = choice;
  const onChange = (change: ChoiceChange) => actions.onChange(name, change);
  const sending = useRef(false);
  const gone = useRef(false);
  const naming = useNameEdit({
    name,
    onSave: async (to, left) => {
      sending.current = true;
      const result = await actions.onRename(name, to, () => left || gone.current);
      // After Enter the menu closes, so its name isn't sent again.
      sending.current = result.saved && !left;
      if (result.saved && left) naming.reopen(to);
      else if (result.saved && !gone.current) onClose();
      return result;
    },
    onClose: (left) => {
      if (left) naming.change(name);
      else onClose();
    },
  });
  const send = (left: boolean) => {
    if (!sending.current && !(left && escaped.current)) naming.send(left);
  };
  // A click outside can remove the field before it hears that the focus left.
  const leave = useRef(send);
  useLayoutEffect(() => {
    leave.current = send;
  });
  useLayoutEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      leave.current(true);
    };
  }, []);
  return (
    <>
      <div className="p-0.5 pb-1.5">
        <PropertyInput
          label="Choice name"
          value={naming.typed}
          error={naming.problem}
          busy={naming.busy}
          focus={focusName}
          className="rounded-field px-3 max-sm:text-base"
          onChange={naming.change}
          onSend={send}
          onCancel={onEscape}
        />
      </div>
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
      <div className="border-border mt-1 border-t pt-1">
        <button
          type="button"
          className="text-menu rounded-menu-item text-destructive-text hover:bg-destructive/10 focus-visible:bg-destructive/10 dark:hover:bg-destructive/20 dark:focus-visible:bg-destructive/20 flex min-h-8 w-full items-center gap-2.5 px-3 text-left outline-none max-sm:min-h-11"
          onClick={() => {
            onClose();
            actions.onDelete(name);
          }}
        >
          <UiIcon icon="ui.action.move-to-trash" size={18} />
          Delete
        </button>
      </div>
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
      className="group/setting text-menu rounded-menu-item hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent flex min-h-8 w-full items-center gap-2.5 px-3 text-left outline-none max-sm:min-h-11"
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
