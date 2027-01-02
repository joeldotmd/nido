import { Button, cn, Popover, Tooltip, TooltipContent, TooltipTrigger, UiIcon } from "@nido/ui";
import { useId, useRef, useState, type ReactNode } from "react";
import { agentInstalled, type InstallProgress } from "../client/install-view";
import {
  currentEffort,
  currentModel,
  favoriteChoice,
  favoriteRows,
  recentRows,
  shortModelName,
  splitModels,
  withModel,
  type RecentRow,
} from "../client/options";
import type { AgentModel, AgentOptionsAnswer, AgentSummary, RecentChoice } from "../contract";
import {
  AgentIcon,
  AgentLogo,
  FavoritesButton,
  InstallRow,
  type InstallableAgent,
} from "./AgentInstall";
import { EffortSlider } from "./EffortSlider";
import { MenuSheet } from "./MenuSheet";

/** Why an agent can't take a chat yet, or null when it can. */
export function agentUnready(agent: Pick<AgentSummary, "status" | "adapter">): string | null {
  if (!agentInstalled(agent)) return "Not installed";
  switch (agent.status) {
    case "ready":
      return null;
    case "not-installed":
      return "Not installed";
    case "too-old":
      return "Needs an update";
  }
}

/** The visible heading also names the group for screen readers. */
function MenuSection({
  title,
  children,
}: {
  title: string;
  /** Use the heading ID with `aria-labelledby` to label a control in this section. */
  children: ReactNode | ((titleId: string) => ReactNode);
}) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId} className="flex flex-col">
      <div id={titleId} className="text-menu-sm text-muted-foreground px-2 py-1.5">
        {title}
      </div>
      {typeof children === "function" ? children(titleId) : children}
    </div>
  );
}

/** Omit `selected` for recent choices. Only model rows have a checked state. */
function MenuRow({
  selected,
  expanded,
  dimmed = false,
  hasStar = false,
  onSelect,
  children,
}: {
  selected?: boolean;
  /** Set only on rows that reveal more rows below them. */
  expanded?: boolean;
  /** An agent that isn't installed still has a selectable row. */
  dimmed?: boolean;
  /** Reserve space for the separate star button beside the check. */
  hasStar?: boolean;
  onSelect(): void;
  children: ReactNode;
}) {
  const describedBy = useId();
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-expanded={expanded}
      aria-describedby={dimmed ? describedBy : undefined}
      onClick={onSelect}
      className={cn(
        "text-menu rounded-menu-item hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex min-h-(--control-height) w-full items-center gap-2 px-2 py-1 text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset max-sm:min-h-(--touch-target-size)",
        dimmed && "text-muted-foreground",
      )}
    >
      {children}
      {dimmed ? (
        <span id={describedBy} hidden>
          Not installed
        </span>
      ) : null}
      {hasStar ? (
        <span aria-hidden className="ml-auto w-7 shrink-0 max-sm:w-(--touch-target-size)" />
      ) : null}
      {selected ? (
        <UiIcon icon="ui.menu.checked" className={cn("size-4 shrink-0", !hasStar && "ml-auto")} />
      ) : null}
    </button>
  );
}

function FavoriteStar({ saved, onChange }: { saved: boolean; onChange(saved: boolean): void }) {
  const label = saved ? "Remove from favorites" : "Add to favorites";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          onClick={() => onChange(!saved)}
          className="absolute top-1/2 right-7 -translate-y-1/2 max-sm:size-(--touch-target-size)"
        >
          <UiIcon icon="ui.action.favorite" active={saved} size={16} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );
}

/** These controls keep focus when a click outside the menu closes it. */
const takesFocus =
  "a[href], button, input, textarea, select, [contenteditable=true], [tabindex='0']";

/**
 * The agent chip and the model button open the same menu. The model button appears
 * once the agent lists models. The star beside the current model saves or removes
 * the agent, model, and effort level together, even in an existing chat.
 * The star in the agent row opens Favorites in place of Recent, Model, and Effort.
 * An existing chat shows only its own agent and that agent's favorites, and the menu
 * always opens on the models. In a new chat it opens on Favorites when the current
 * choice is a favorite or nothing was chosen yet. Choosing a favorite or recent choice
 * closes the menu unless the agent needs installation. Choosing an installed agent with
 * models, picking a model, or changing effort keeps the menu open.
 */
export function AgentMenu({
  agents,
  choice,
  optionsOf,
  progress,
  favorites,
  onChange,
  onFavorite,
  onInstall,
  onCancel,
  button = "agent",
  fixedAgent = false,
  nothingChosen = false,
  phone = false,
  afterClose,
}: {
  agents: readonly InstallableAgent[];
  /** The selected agent, model, and effort, or null if no agent is ready to use. */
  choice: RecentChoice | null;
  /** Returns null if the agent's options are unavailable in this chat. */
  optionsOf(agentId: string): AgentOptionsAnswer | null;
  progress(agentId: string): InstallProgress;
  /** Null means the first request is pending. "failed" keeps both stars visible. */
  favorites: readonly RecentChoice[] | "failed" | null;
  onChange(choice: RecentChoice): void;
  onFavorite(choice: RecentChoice, saved: boolean): void;
  onInstall(agentId: string): void;
  onCancel(agentId: string): void;
  button?: "agent" | "model";
  /** After the first message, the chat keeps its agent and the menu offers no other. */
  fixedAgent?: boolean;
  /** Whether a new chat still has the agent and model it started with. */
  nothingChosen?: boolean;
  /** Whether the screen is a phone's, where the menu is a sheet from the bottom. */
  phone?: boolean;
  /**
   * Use this callback to focus the message field when the menu closes. Skip it if another
   * control took focus. Without a callback, focus returns to the button.
   * Phones always return focus to the button to avoid opening the keyboard.
   */
  afterClose?(): void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // An agent that isn't installed, picked in the menu, whose install row shows under the logos.
  const [installing, setInstalling] = useState<string | null>(null);
  const [showsFavorites, setShowsFavorites] = useState(false);
  const [showsMore, setShowsMore] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const isInstalled = (id: string) => agents.some((each) => each.id === id && agentInstalled(each));
  const chosen = agents.find(({ id }) => id === choice?.agent) ?? null;
  const shown = agents.find(({ id }) => id === installing) ?? null;
  const options = choice && optionsOf(choice.agent);
  const model = options && currentModel(options, choice.model);
  const recent =
    options && recentRows(options.recent, choice, (id) => (isInstalled(id) ? optionsOf(id) : null));
  if (button === "model" && !options?.models.length) return null;

  const close = () => {
    setOpen(false);
    setInstalling(null);
    setShowsFavorites(false);
    setShowsMore(false);
    // On phones, the sheet restores focus in `onCloseAutoFocus`.
    if (phone) return;
    // Wait for the browser to focus the clicked control before deciding where to return focus.
    setTimeout(() => {
      if (document.activeElement?.matches(takesFocus)) return;
      if (afterClose) afterClose();
      else buttonRef.current?.focus();
    });
  };
  const focusButton = (event: Event) => {
    event.preventDefault();
    buttonRef.current?.focus();
  };
  const pick = (each: InstallableAgent) => {
    setShowsFavorites(false);
    if (!fixedAgent && !agentInstalled(each)) {
      setInstalling(each.id);
      return;
    }
    setInstalling(null);
    if (each.id !== choice?.agent) {
      setShowsMore(false);
      onChange({ agent: each.id, model: null, effort: null });
    }
    if (!optionsOf(each.id)?.models.length) close();
  };
  const choose = (next: RecentChoice) => {
    onChange(next);
    close();
  };
  const nameOf = (id: string) => agents.find((agent) => agent.id === id)?.name ?? id;
  const rowContent = ({ choice: { agent: id }, model, effort }: RecentRow) => {
    const agent = agents.find((each) => each.id === id);
    return (
      <>
        {agent ? <AgentIcon agent={agent} /> : null}
        <span className="truncate">
          {[nameOf(id), model, effort].filter((part) => part !== null).join(" · ")}
        </span>
      </>
    );
  };
  const pickFavorite = (favorite: RecentChoice) => {
    const agent = agents.find(({ id }) => id === favorite.agent);
    // An existing chat already shows its agent's install row above the message box.
    if (fixedAgent || (agent && agentInstalled(agent))) return choose(favorite);
    // The install row replaces the focused favorite, so move focus to the menu first.
    menuRef.current?.focus();
    setShowsFavorites(false);
    setInstalling(favorite.agent);
  };
  const saves = choice && options && favoriteChoice(choice, options);
  const logos = fixedAgent ? agents.filter(({ id }) => id === choice?.agent) : agents;
  const offered =
    favorites === "failed"
      ? []
      : (favorites ?? []).filter(({ agent }) => !fixedAgent || agent === choice?.agent);
  const favorited = favoriteRows(offered, choice, optionsOf);
  const savedAs = favorited.filter(({ current }) => current).map((row) => row.choice);
  const changeFavorite = (save: boolean) => {
    if (save && saves) onFavorite(saves, true);
    // Several favorites can match once defaults resolve. Remove them all to clear the star.
    else for (const favorite of savedAs) onFavorite(favorite, false);
  };

  const recentSection =
    recent && recent.length > 0 ? (
      <MenuSection title="Recent">
        {recent.map((row) => (
          <MenuRow key={JSON.stringify(row.choice)} onSelect={() => choose(row.choice)}>
            {rowContent(row)}
          </MenuRow>
        ))}
      </MenuSection>
    ) : null;
  const modelRow = (choice: RecentChoice, each: AgentModel) => {
    const selected = each.id === model?.id;
    const hasStar = selected && favorites !== null;
    return (
      <div key={each.id} className="relative">
        <MenuRow
          selected={selected}
          hasStar={hasStar}
          // Keep the menu open so the user can set effort right away.
          onSelect={() => onChange({ agent: choice.agent, ...withModel(choice, each) })}
        >
          <span className="truncate">{each.name}</span>
        </MenuRow>
        {hasStar ? <FavoriteStar saved={savedAs.length > 0} onChange={changeFavorite} /> : null}
      </div>
    );
  };
  const { top, more } = splitModels(options?.models ?? [], model);
  const modelSection =
    shown === null && choice && top.length > 0 ? (
      <MenuSection title="Model">
        {/* Keep one flat list so a model keeps focus when it moves up. */}
        {[
          ...top.map((each) => modelRow(choice, each)),
          more.length > 0 ? (
            <MenuRow
              key="more models"
              expanded={showsMore}
              onSelect={() => setShowsMore(!showsMore)}
            >
              <span className="text-muted-foreground truncate">More models</span>
              <UiIcon
                icon={showsMore ? "ui.action.show-less" : "ui.action.show-more"}
                className="text-muted-foreground ml-auto size-4 shrink-0"
              />
            </MenuRow>
          ) : null,
          ...(showsMore ? more.map((each) => modelRow(choice, each)) : []),
        ]}
      </MenuSection>
    ) : null;
  const effort = model ? currentEffort(model, choice?.effort ?? null) : null;
  const effortSection =
    modelSection && choice && model?.efforts && effort !== null ? (
      <MenuSection title="Effort">
        {(titleId) => (
          <EffortSlider
            key={model.id}
            efforts={model.efforts ?? []}
            effort={effort}
            labelledBy={titleId}
            onChange={(level) => onChange({ agent: choice.agent, model: model.id, effort: level })}
          />
        )}
      </MenuSection>
    ) : null;
  // Only show “No favorites yet” when nothing is saved for the agents in this menu.
  const noFavorites =
    favorites === "failed"
      ? "Favorites not loaded."
      : favorited.length === 0
        ? "No favorites available."
        : null;
  const favoritesSection =
    favorites === "failed" || offered.length > 0 ? (
      <MenuSection title="Favorites">
        {noFavorites !== null ? <p className="text-menu px-2 py-1">{noFavorites}</p> : null}
        {favorited.map((row) => (
          <MenuRow
            key={JSON.stringify(row.choice)}
            selected={row.current}
            dimmed={!isInstalled(row.choice.agent)}
            onSelect={() => pickFavorite(row.choice)}
          >
            {rowContent(row)}
          </MenuRow>
        ))}
      </MenuSection>
    ) : (
      <div className="flex flex-col gap-1 px-2 py-6 text-center">
        <p className="text-menu font-medium">No favorites yet</p>
        <p className="text-menu-sm text-muted-foreground">
          To add a favorite, click the star next to a model.
        </p>
      </div>
    );
  const menu = (
    <div ref={menuRef} tabIndex={-1} className="flex flex-col outline-none">
      {logos.length > 0 ? (
        <div className="flex flex-wrap gap-2 p-3">
          {favorites !== null ? (
            <FavoritesButton
              selected={showsFavorites}
              onSelect={() => {
                setInstalling(null);
                setShowsFavorites(true);
              }}
            />
          ) : null}
          {logos.map((each) => (
            <AgentLogo
              key={each.id}
              agent={each}
              selected={!showsFavorites && each.id === (shown?.id ?? chosen?.id)}
              dimmed={!agentInstalled(each)}
              onSelect={() => pick(each)}
            />
          ))}
        </div>
      ) : null}
      {shown !== null ? (
        <div className="border-t p-4">
          <InstallRow
            agent={shown}
            progress={progress(shown.id)}
            onInstall={() => onInstall(shown.id)}
            onCancel={() => onCancel(shown.id)}
          />
        </div>
      ) : null}
      {showsFavorites ? (
        <div className="border-t p-2">{favoritesSection}</div>
      ) : recentSection || modelSection ? (
        <div className={cn("flex flex-col gap-2 p-2", logos.length > 0 && "border-t")}>
          {recentSection}
          {modelSection}
          {effortSection}
        </div>
      ) : null}
    </div>
  );
  const show = () => {
    setShowsFavorites(!fixedAgent && favorited.length > 0 && (nothingChosen || savedAs.length > 0));
    setOpen(true);
  };
  const buttonProps = {
    ref: buttonRef,
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    onClick: () => (open ? close() : show()),
  } as const;
  return (
    <>
      {button === "agent" ? (
        <Button
          {...buttonProps}
          variant="ghost"
          size="sm"
          className="text-muted-foreground max-w-56"
          aria-label="Agent and model"
        >
          {chosen !== null ? <AgentIcon agent={chosen} /> : null}
          <span className="truncate">{chosen?.name ?? "Agent"}</span>
          <UiIcon icon="ui.dropdown.indicator" />
        </Button>
      ) : (
        <Button
          {...buttonProps}
          variant="ghost"
          className="bg-foreground/8 hover:bg-foreground/12 dark:hover:bg-foreground/12 aria-expanded:bg-foreground/12 max-w-56 min-w-0 shrink"
          aria-label={model ? `Model: ${model.name}` : "Model"}
        >
          <span className="truncate">{model ? shortModelName(model.name) : "Model"}</span>
        </Button>
      )}
      {phone ? (
        <MenuSheet
          open={open}
          onOpenChange={(next) => (next ? show() : close())}
          onCloseAutoFocus={focusButton}
          title="Agent and model"
        >
          {menu}
        </MenuSheet>
      ) : open ? (
        <Popover
          anchor={buttonRef}
          side="top"
          align="start"
          // In short windows, let the menu overlap the button to keep the slider visible.
          coversAnchor
          // Focusing the star would show its tooltip, and the first Escape would close only that.
          initialFocus={menuRef}
          onClose={close}
          aria-label="Agent and model"
          className="flex max-h-(--available-height) w-max max-w-[min(500px,calc(100vw-20px))] min-w-[min(360px,calc(100vw-20px))] flex-col overflow-y-auto"
        >
          {menu}
        </Popover>
      ) : null}
    </>
  );
}
