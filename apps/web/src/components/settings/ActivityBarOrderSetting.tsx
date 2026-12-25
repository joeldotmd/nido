import { ACTIVITY_CONTEXT_IDS, SETTING_TEXT } from "@nido/core/setting-choices";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, moved, Skeleton, UiIcon, useHoldToMove } from "@nido/ui";
import { contextsInOrder } from "@/components/nido/activity-contexts";
import { InfoTooltip } from "@/components/nido/InfoTooltip";
import { isMacPlatform } from "@/components/nido/use-show-hidden";
import type { ActivityContext } from "@/components/nido/workspace-types";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

type Direction = "up" | "down";

const MOVE = {
  up: { label: "Move up", icon: "ui.order.move-up", key: "ArrowUp", arrow: "↑" },
  down: { label: "Move down", icon: "ui.order.move-down", key: "ArrowDown", arrow: "↓" },
} as const;

/**
 * A row moves by Alt+Up or Alt+Down on one of its buttons, or by holding and dragging it as on the
 * bar (`useHoldToMove`). Escape puts a held row back without closing the Settings window. Each move
 * saves the whole order. The button used keeps focus, or the row's other button at an end, and
 * screen readers hear where the row went.
 */
export function ActivityBarOrderSetting() {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    "activityBar.order",
    snapshot?.values["activityBar.order"],
  );
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    error,
  );
  const { title, description, note } = SETTING_TEXT["activityBar.order"];
  const noteId = `${id}-note`;
  const hint = useId();
  const disabled = block !== null || shown === undefined;
  const contexts = shown && contextsInOrder(shown);
  const [status, setStatus] = useState("");
  // The button used last, which keeps focus once the list shows the new order.
  const pressed = useRef<{ context: ActivityContext; direction: Direction } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const rows = useRef(new Map<ActivityContext, HTMLLIElement>());
  const ids = contexts?.map((context) => context.id) ?? [];
  const order = ids.join("\n");

  useLayoutEffect(() => {
    const last = pressed.current;
    pressed.current = null;
    if (!last) return;
    const other = last.direction === "up" ? "down" : "up";
    const same = buttons.current.get(`${last.context}-${last.direction}`);
    (same?.disabled ? buttons.current.get(`${last.context}-${other}`) : same)?.focus();
  }, [order]);

  function save(next: ActivityContext[], context: ActivityContext) {
    const label = contexts?.find((each) => each.id === context)?.label ?? context;
    setStatus(`${label} moved to position ${next.indexOf(context) + 1} of ${next.length}`);
    void choose(next);
  }

  function move(context: ActivityContext, direction: Direction) {
    const from = ids.indexOf(context);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from < 0 || to < 0 || to >= ids.length) return;
    pressed.current = { context, direction };
    save(moved(ids, context, to), context);
  }

  const hold = useHoldToMove<ActivityContext>({
    ids,
    buttons: rows,
    onMove: disabled ? undefined : (next, context) => save(next, context),
  });

  // Alt+Up and Alt+Down on a row's button move the row, as on the bar.
  function onRowKeyDown(event: KeyboardEvent, context: ActivityContext) {
    if (disabled || !event.altKey) return;
    const direction = event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : null;
    if (!direction) return;
    event.preventDefault();
    const focused = (["up", "down"] as const).find(
      (each) => buttons.current.get(`${context}-${each}`) === event.target,
    );
    move(context, direction);
    // Focus stays on the button that had it, not the one for the key.
    if (pressed.current && focused) pressed.current.direction = focused;
  }

  const isDefault = contexts?.every((context, index) => context.id === ACTIVITY_CONTEXT_IDS[index]);
  const mac = isMacPlatform();

  return (
    <div
      role="group"
      aria-labelledby={titleId}
      aria-describedby={`${describedBy} ${noteId}`}
      className="pb-3"
    >
      <SettingsRow
        title={title}
        description={description}
        titleId={titleId}
        descriptionId={descriptionId}
        note={
          <p id={noteId} className="nido-settings-meta mt-1">
            {note}
          </p>
        }
        footer={shownError && <SettingsMessage id={errorId} error={shownError} />}
      >
        <Button
          variant="outline"
          size="sm"
          disabled={disabled || isDefault}
          onClick={() => {
            setStatus("");
            void choose([...ACTIVITY_CONTEXT_IDS]);
          }}
        >
          <UiIcon icon="ui.order.restore-defaults" size="text" />
          Restore defaults
        </Button>
      </SettingsRow>
      {contexts === undefined ? (
        <div className="space-y-2">
          <Skeleton className="h-(--control-height-lg) w-full" />
          <Skeleton className="h-(--control-height-lg) w-full" />
          <Skeleton className="h-(--control-height-lg) w-full" />
        </div>
      ) : (
        <ol
          ref={hold.column}
          aria-labelledby={titleId}
          className="rounded-surface divide-y border-(length:--inset-border-width)"
        >
          {hold.order.map((contextId) => {
            const context = contexts.find((each) => each.id === contextId);
            if (!context) return null;
            const index = ids.indexOf(context.id);
            const held = hold.held === context.id;
            return (
              <li
                key={context.id}
                ref={(row) => {
                  if (row) rows.current.set(context.id, row);
                  else rows.current.delete(context.id);
                }}
                {...hold.handlers(context.id)}
                // The click that ends a hold, on a Move button, moves nothing more.
                onClickCapture={(event) => {
                  if (!hold.endsHold()) return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onKeyDown={(event) => onRowKeyDown(event, context.id)}
                data-held={held || undefined}
                style={held ? { transform: `translateY(${hold.offset}px)` } : undefined}
                className={cn(
                  "flex flex-wrap items-center gap-x-(--order-row-gap) py-(--settings-list-row-padding-y) pr-(--settings-list-row-padding-end) pl-(--settings-list-row-padding-start)",
                  !disabled && "touch-manipulation select-none [-webkit-touch-callout:none]",
                  held &&
                    "bg-background rounded-control relative z-10 cursor-grabbing shadow-(--held-row-shadow)",
                )}
              >
                <span className="text-ui-sm flex min-w-0 grow items-center gap-3">
                  <UiIcon icon={context.icon} />
                  <span className="min-w-0 truncate">{context.label}</span>
                </span>
                <span className="ml-auto flex shrink-0">
                  {(["up", "down"] as const).map((direction) => {
                    const { label, icon, key, arrow } = MOVE[direction];
                    const off =
                      disabled || (direction === "up" ? index === 0 : index === ids.length - 1);
                    return (
                      <InfoTooltip
                        key={direction}
                        label={label}
                        shortcut={mac ? `⌥${arrow}` : `Alt+${arrow}`}
                        wrapTrigger={off}
                      >
                        <Button
                          ref={(button) => {
                            const name = `${context.id}-${direction}`;
                            if (button) buttons.current.set(name, button);
                            else buttons.current.delete(name);
                          }}
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Move ${context.label} ${direction}`}
                          aria-describedby={hint}
                          aria-keyshortcuts={`Alt+${key}`}
                          disabled={off}
                          onClick={() => move(context.id, direction)}
                        >
                          <UiIcon icon={icon} />
                        </Button>
                      </InfoTooltip>
                    );
                  })}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <span id={hint} hidden>
        Press and hold a row to move it, or press Alt+Up or Alt+Down.
      </span>
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}
