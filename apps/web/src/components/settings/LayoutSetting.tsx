import {
  completePanelLayout,
  defaultPanelLayout,
  SETTING_TEXT,
  type PanelLayout,
  type PanelViewId,
} from "@nido/core/setting-choices";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, moved, UiIcon, useHoldToMove } from "@nido/ui";
import { InfoTooltip } from "@/components/nido/InfoTooltip";
import { ItemIconSkeleton } from "@/components/nido/ItemIconSkeleton";
import { DETAILS_VIEW, panelViews } from "@/components/nido/panel-views";
import { TextSkeleton } from "@/components/nido/TextSkeleton";
import { isMacPlatform } from "@/components/nido/use-show-hidden";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { settingsListClass, SettingsListSkeleton } from "./ControlSkeletons";
import { SettingsMessage } from "./SettingsMessage";
import { SettingsRow } from "./SettingsRow";
import { useSettingChoice } from "./use-setting-choice";
import { useSettingRow } from "./use-setting-row";

type Direction = "up" | "down";

const MOVE = {
  up: { label: "Move up", icon: "ui.order.move-up", key: "ArrowUp", arrow: "↑" },
  down: { label: "Move down", icon: "ui.order.move-down", key: "ArrowDown", arrow: "↓" },
} as const;

const PANELS = [
  { position: "left", label: "Left panel" },
  { position: "right", label: "Right panel" },
] as const;

const rowClass =
  "flex flex-wrap items-center gap-x-(--order-row-gap) py-(--settings-list-row-padding-y) pr-(--settings-list-row-padding-end) pl-(--settings-list-row-padding-start)";

/**
 * While the view order loads, show the up button as disabled in the first row and the down button
 * as disabled in the last.
 */
function RowSkeleton({ first, last }: { first: boolean; last: boolean }) {
  return (
    <>
      <span className="text-ui-sm flex min-w-0 grow items-center gap-3">
        <ItemIconSkeleton kind={null} name={null} size={20} />
        <TextSkeleton length={8} />
      </span>
      <span className="ml-auto flex shrink-0">
        {(["up", "down"] as const).map((direction) => (
          <Button
            key={direction}
            variant="ghost"
            size="icon-sm"
            disabled={direction === "up" ? first : last}
          >
            <UiIcon icon={MOVE[direction].icon} />
          </Button>
        ))}
      </span>
    </>
  );
}

/**
 * Reorder views within each panel and save both lists together in `layout.views`.
 * To move a view between panels, use its activity bar menu.
 */
export function LayoutSetting() {
  const { snapshot } = useSettings();
  const { shown, choose, block, error } = useSettingChoice(
    "layout.views",
    snapshot?.values["layout.views"],
  );
  const { id, titleId, descriptionId, errorId, shownError, describedBy } = useSettingRow(
    block,
    error,
  );
  const { title, description, note } = SETTING_TEXT["layout.views"];
  const noteId = `${id}-note`;
  const disabled = block !== null || shown === undefined;
  const layout = shown && completePanelLayout(shown);
  const [status, setStatus] = useState("");
  const isDefault = layout && JSON.stringify(layout) === JSON.stringify(defaultPanelLayout());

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
          <p id={noteId} className="nido-settings-note mt-1">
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
            void choose(defaultPanelLayout());
          }}
        >
          <UiIcon icon="ui.order.restore-defaults" size="text" />
          Restore defaults
        </Button>
      </SettingsRow>
      {layout === undefined ? (
        <div className="space-y-4">
          {PANELS.map(({ position, label }) => (
            <div key={position}>
              <p className="text-ui-sm mb-2 font-medium">{label}</p>
              <SettingsListSkeleton
                count={defaultPanelLayout()[position].length}
                rowClassName={rowClass}
                row={(index) => (
                  <RowSkeleton
                    first={index === 0}
                    last={index === defaultPanelLayout()[position].length - 1}
                  />
                )}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {PANELS.map((panel) => (
            <PanelViewList
              key={panel.position}
              label={panel.label}
              views={layout[panel.position]}
              disabled={disabled}
              onChange={(views, status) => {
                setStatus(status);
                void choose({ ...layout, [panel.position]: views } satisfies PanelLayout);
              }}
            />
          ))}
        </div>
      )}
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}

/**
 * Drag a row or press Alt+Up or Alt+Down on a move button. Escape cancels a drag without
 * closing Settings. If the move disables the focused button, focus moves to the other one.
 * Details stays last.
 */
function PanelViewList({
  label,
  views,
  disabled,
  onChange,
}: {
  label: string;
  views: readonly PanelViewId[];
  disabled: boolean;
  /** Report the new order and the screen reader announcement. */
  onChange(views: PanelViewId[], status: string): void;
}) {
  const labelId = useId();
  const hint = useId();
  const mac = isMacPlatform();
  const contexts = panelViews(views);
  const hasDetails = views.includes(DETAILS_VIEW.id);
  const ids: PanelViewId[] = views.filter((id) => id !== DETAILS_VIEW.id);
  // The button used last, which keeps focus once the list shows the new order.
  const pressed = useRef<{ context: PanelViewId; direction: Direction } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const rows = useRef(new Map<PanelViewId, HTMLLIElement>());
  const order = ids.join("\n");

  useLayoutEffect(() => {
    const last = pressed.current;
    pressed.current = null;
    if (!last) return;
    const other = last.direction === "up" ? "down" : "up";
    const same = buttons.current.get(`${last.context}-${last.direction}`);
    (same?.disabled ? buttons.current.get(`${last.context}-${other}`) : same)?.focus();
  }, [order]);

  function save(next: PanelViewId[], context: PanelViewId) {
    const label = contexts.find((each) => each.id === context)?.label ?? context;
    onChange(
      hasDetails ? [...next, DETAILS_VIEW.id] : next,
      `${label} moved to position ${next.indexOf(context) + 1} of ${next.length}`,
    );
  }

  function move(context: PanelViewId, direction: Direction) {
    const from = ids.indexOf(context);
    const to = direction === "up" ? from - 1 : from + 1;
    if (from < 0 || to < 0 || to >= ids.length) return;
    pressed.current = { context, direction };
    save(moved(ids, context, to), context);
  }

  const hold = useHoldToMove<PanelViewId>({
    ids,
    buttons: rows,
    onMove: disabled ? undefined : (next, context) => save(next, context),
  });

  // Alt+Up and Alt+Down on a row's button move the row, as on the bar.
  function onRowKeyDown(event: KeyboardEvent, context: PanelViewId) {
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

  const drawn = hasDetails ? [...hold.order, DETAILS_VIEW.id] : hold.order;

  return (
    <div>
      <p id={labelId} className="text-ui-sm mb-2 font-medium">
        {label}
      </p>
      {contexts.length === 0 ? (
        <p className="text-ui-sm text-muted-foreground">This panel is empty</p>
      ) : (
        <ol ref={hold.column} aria-labelledby={labelId} className={settingsListClass}>
          {drawn.map((contextId) => {
            const context = contexts.find((each) => each.id === contextId);
            if (!context) return null;
            const index = ids.indexOf(context.id);
            const held = hold.held === context.id;
            const movable = !disabled && index !== -1;
            return (
              <li
                key={context.id}
                ref={(row) => {
                  if (row) rows.current.set(context.id, row);
                  else rows.current.delete(context.id);
                }}
                {...(movable ? hold.handlers(context.id) : {})}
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
                  rowClass,
                  movable && "touch-manipulation select-none [-webkit-touch-callout:none]",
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
                      !movable || (direction === "up" ? index === 0 : index === ids.length - 1);
                    return (
                      <InfoTooltip
                        key={direction}
                        label={label}
                        shortcut={mac ? `⌥${arrow}` : `Alt+${arrow}`}
                        wrapTrigger={off}
                        // A hold here moves the row.
                        pressAndHold={!movable}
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
    </div>
  );
}
