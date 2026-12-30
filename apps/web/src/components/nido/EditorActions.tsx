import { type ReactNode, useRef, useState } from "react";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UiIcon,
} from "@nido/ui";
import { InfoTooltip } from "./InfoTooltip";
import { loadSourceViewer } from "./source-viewer-loader";
import type { IconRoleId } from "@nido/core/icon-roles";
import type { ItemMode, ItemSummary } from "@nido/core/content-contract";
import { BAR_ACTION_IDS, copyLinkHandler, ITEM_ACTIONS } from "./item-actions";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { PanelMaximizeButton } from "./panel-maximize";
import type { SaveStatus } from "./save-queue";
import { SaveStatusIndicator } from "./SaveStatusIndicator";
import { LayoutToggle, type LayoutToggleOption } from "./LayoutToggle";
import type { LayoutMode } from "./workspace-types";

const layoutOptions = [
  { value: "grid", label: "Grid", icon: "ui.layout.grid" },
  { value: "list", label: "List", icon: "ui.layout.list" },
] as const satisfies readonly LayoutToggleOption<LayoutMode>[];

const editorModeConfig = {
  page: { label: "Page", icon: "ui.representation.page" },
  collection: { label: "Collection", icon: "ui.representation.collection" },
  preview: { label: "Preview", icon: "ui.representation.preview" },
  contents: { label: "Contents", icon: "ui.representation.contents" },
  source: { label: "Source", icon: "ui.representation.source" },
} satisfies Record<ItemMode, { label: string; icon: IconRoleId }>;

/** The order the menu lists modes in, whichever the item opens in. */
const MODE_ORDER: readonly ItemMode[] = ["page", "collection", "preview", "contents", "source"];

/**
 * The item's modes as one dropdown, at every width: closed, the current mode's icon and name under a
 * small "Mode" caption, with no tint behind it; open, the item's modes with a check on the current
 * one. Pointing at or focusing Source loads its viewer ahead of the pick.
 */
function EditorModeSwitcher({
  mode,
  availableModes,
  onModeChange,
}: {
  mode: ItemMode;
  availableModes: readonly ItemMode[];
  onModeChange(mode: ItemMode): void;
}) {
  const current = editorModeConfig[mode];
  return (
    <Select
      value={mode}
      onValueChange={(value) => {
        const picked = availableModes.find((available) => available === value);
        if (picked) onModeChange(picked);
      }}
    >
      <SelectTrigger
        aria-label="Mode"
        className="text-ui-sm text-foreground hover:bg-accent dark:hover:bg-accent rounded-navigation gap-(--bar-mode-gap) border-0 bg-transparent px-(--bar-mode-padding-x) font-medium shadow-none dark:bg-transparent"
      >
        <SelectValue>
          <UiIcon icon={current.icon} size="text" className="text-current" />
          {/* The caption sits above the mode's name, so it adds no width. */}
          <span className="flex flex-col items-start">
            <span
              aria-hidden="true"
              className="text-muted-foreground text-ui-tooltip leading-3 font-semibold"
            >
              Mode
            </span>
            <span className="leading-4">{current.label}</span>
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        {MODE_ORDER.filter((value) => availableModes.includes(value)).map((value) => {
          const option = editorModeConfig[value];
          const preload = value === "source" ? () => void loadSourceViewer() : undefined;
          return (
            <SelectItem key={value} value={value} onPointerEnter={preload} onFocus={preload}>
              <UiIcon icon={option.icon} size="text" className="text-current" />
              {option.label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

function TooltipIconButton({
  label,
  description,
  disabled,
  onClick,
  children,
}: {
  label: string;
  description: string;
  disabled?: boolean;
  onClick?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <InfoTooltip label={label} description={description} wrapTrigger={disabled}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </Button>
    </InfoTooltip>
  );
}

/**
 * The shown item's actions, after the mode dropdown when it has more than one mode, and in
 * Contents after Grid and List (`layout`), which take the dropdown's place when there is none. While the item
 * loads (`pending`), they show as they will, but can't be used or reached yet. The bar's buttons,
 * Favorite, Share and Copy link, come in the order of `BAR_ACTION_IDS`; Share isn't available
 * yet, and Favorite does nothing yet; Copy link copies the address `link` gives, where the browser
 * has a clipboard. Where the `bar` container is under 768px wide, they leave the bar and go into
 * More actions instead, after the New group on an item that can hold others. The panel's Maximize
 * comes just before More actions, which is always last, and works while the item loads.
 */
export function EditorActions({
  mode,
  availableModes,
  onModeChange,
  onShowDetails,
  item = null,
  layout,
  link,
  pending = false,
  saveStatus = null,
}: {
  mode: ItemMode;
  availableModes: readonly ItemMode[];
  onModeChange(mode: ItemMode): void;
  onShowDetails(): void;
  /** The shown item, for its Download and Rename; null while it loads. */
  item?: ItemSummary | null;
  /** Contents' layout and how to change it, for its Grid and List switch; none in other modes. */
  layout?: { value: LayoutMode; onChange(layout: LayoutMode): void } | undefined;
  /** The shown item's public address, for Copy link; none while it loads. */
  link?: (() => string) | undefined;
  pending?: boolean;
  /** The shown file's save status, before the mode dropdown; none while nothing can be typed. */
  saveStatus?: SaveStatus | null;
}) {
  const canSwitchMode = availableModes.length > 1;
  const barButtons = useRef<HTMLDivElement>(null);
  const [buttonsInMenu, setButtonsInMenu] = useState(false);
  const copyLink = copyLinkHandler(link);

  return (
    <div className="flex items-center gap-(--bar-gap)">
      <div className="contents" inert={pending}>
        {saveStatus === null ? null : (
          <span className="mr-(--bar-status-gap)">
            <SaveStatusIndicator status={saveStatus} />
          </span>
        )}
        {canSwitchMode ? (
          <>
            <EditorModeSwitcher
              mode={mode}
              availableModes={availableModes}
              onModeChange={onModeChange}
            />
            {layout ? null : (
              <span
                className="bg-divider mx-(--bar-divider-margin-x) h-(--bar-divider-height) w-px max-sm:mx-0"
                aria-hidden="true"
              />
            )}
          </>
        ) : null}
        {layout ? (
          <>
            <LayoutToggle<LayoutMode>
              value={layout.value}
              options={layoutOptions}
              onChange={layout.onChange}
              label="Contents layout"
            />
            <span
              className="bg-divider mx-(--bar-divider-margin-x) h-(--bar-divider-height) w-px"
              aria-hidden="true"
            />
          </>
        ) : null}
        {/* Outside a `bar` container, such as in the icon catalog, they always show. */}
        <div ref={barButtons} className="flex items-center gap-(--bar-gap) @max-[768px]/bar:hidden">
          {BAR_ACTION_IDS.map((id) => {
            const { label, description, icon, disabled } = ITEM_ACTIONS[id];
            return (
              <TooltipIconButton
                key={id}
                label={label}
                description={description}
                disabled={disabled}
                onClick={id === "copy-link" ? copyLink : undefined}
              >
                <UiIcon icon={icon} />
              </TooltipIconButton>
            );
          })}
        </div>
      </div>
      <PanelMaximizeButton />
      <div className="contents" inert={pending}>
        <ItemActionsMenu
          label="More actions"
          icon="ui.action.more"
          onShowDetails={onShowDetails}
          item={item}
          viewHiddenFiles={mode === "contents"}
          sourceRows={mode === "source"}
          searchRow
          renamePlace="breadcrumb"
          link={link}
          // The menu opens outside the bar, where its container query can't reach, so it asks the
          // buttons whether the bar hid them.
          onOpenChange={(open) => {
            const buttons = barButtons.current;
            if (open && buttons) setButtonsInMenu(getComputedStyle(buttons).display === "none");
          }}
          barActions={buttonsInMenu}
        />
      </div>
    </div>
  );
}
