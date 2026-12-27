import { Button, cn, Popover, Sheet, SheetContent, SheetTitle, UiIcon } from "@nido/ui";
import { useId, useRef, useState, type ReactNode } from "react";
import { agentInstalled, type InstallProgress } from "../client/install-view";
import {
  currentEffort,
  currentModel,
  recentRows,
  shortModelName,
  withModel,
} from "../client/options";
import type { AgentOptionsAnswer, AgentSummary, RecentChoice } from "../contract";
import { AgentIcon, AgentLogo, InstallRow, type InstallableAgent } from "./AgentInstall";
import { EffortSlider } from "./EffortSlider";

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
  onSelect,
  children,
}: {
  selected?: boolean;
  onSelect(): void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="text-menu rounded-menu-item hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex min-h-9 w-full items-center gap-2 px-2 py-1 text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset max-sm:min-h-11"
    >
      {children}
      {selected ? <UiIcon icon="ui.menu.checked" className="ml-auto size-4 shrink-0" /> : null}
    </button>
  );
}

/** These controls keep focus when a click outside the menu closes it. */
const takesFocus =
  "a[href], button, input, textarea, select, [contenteditable=true], [tabindex='0']";

/**
 * The agent chip and the model button open the same menu. Hide the model button until
 * the agent lists models. In a new chat, show agents above recent choices and models.
 * Selecting an installed agent keeps the menu open if it has models to choose from.
 * Picking a model or changing effort keeps the menu open. Picking a recent choice closes it.
 */
export function AgentMenu({
  agents,
  choice,
  optionsOf,
  progress,
  onChange,
  onInstall,
  onCancel,
  button = "agent",
  agentRow = true,
  phone = false,
  afterClose,
}: {
  agents: readonly InstallableAgent[];
  /** The selected agent, model, and effort, or null if no agent is ready to use. */
  choice: RecentChoice | null;
  /** Returns null if the agent's options are unavailable in this chat. */
  optionsOf(agentId: string): AgentOptionsAnswer | null;
  progress(agentId: string): InstallProgress;
  onChange(choice: RecentChoice): void;
  onInstall(agentId: string): void;
  onCancel(agentId: string): void;
  button?: "agent" | "model";
  /** Show the agent row only before the first message. */
  agentRow?: boolean;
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
  const chosen = agents.find(({ id }) => id === choice?.agent) ?? null;
  const shown = agents.find(({ id }) => id === installing) ?? null;
  const options = choice && optionsOf(choice.agent);
  const model = options && currentModel(options, choice.model);
  const recent = options && recentRows(options.recent, choice, optionsOf);
  if (button === "model" && !options?.models.length) return null;

  const close = () => {
    setOpen(false);
    setInstalling(null);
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
    if (!agentInstalled(each)) {
      setInstalling(each.id);
      return;
    }
    setInstalling(null);
    if (each.id !== choice?.agent) onChange({ agent: each.id, model: null, effort: null });
    if (!optionsOf(each.id)?.models.length) close();
  };
  const choose = (next: RecentChoice) => {
    onChange(next);
    close();
  };
  const nameOf = (id: string) => agents.find((agent) => agent.id === id)?.name ?? id;

  const recentSection =
    recent && recent.length > 0 ? (
      <MenuSection title="Recent">
        {recent.map((row) => {
          const agent = agents.find(({ id }) => id === row.choice.agent);
          return (
            <MenuRow key={JSON.stringify(row.choice)} onSelect={() => choose(row.choice)}>
              {agent ? <AgentIcon agent={agent} /> : null}
              <span className="truncate">
                {[nameOf(row.choice.agent), row.model, row.effort]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </span>
            </MenuRow>
          );
        })}
      </MenuSection>
    ) : null;
  const modelSection =
    shown === null && choice && options && options.models.length > 0 ? (
      <MenuSection title="Model">
        {options.models.map((each) => (
          <MenuRow
            key={each.id}
            selected={each.id === model?.id}
            // Keep the menu open so the user can set effort right away.
            onSelect={() => onChange({ agent: choice.agent, ...withModel(choice, each) })}
          >
            <span className="truncate">{each.name}</span>
          </MenuRow>
        ))}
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
  const menu = (
    <div className="flex flex-col">
      {agentRow ? (
        <div className="flex flex-wrap gap-2 p-3">
          {agents.map((each) => (
            <AgentLogo
              key={each.id}
              agent={each}
              selected={each.id === (shown?.id ?? chosen?.id)}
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
      {recentSection || modelSection ? (
        <div className={cn("flex flex-col gap-2 p-2", agentRow && "border-t")}>
          {recentSection}
          {modelSection}
          {effortSection}
        </div>
      ) : null}
    </div>
  );
  const buttonProps = {
    ref: buttonRef,
    "aria-haspopup": "dialog",
    "aria-expanded": open,
    onClick: () => (open ? close() : setOpen(true)),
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
          className="bg-foreground/8 hover:bg-foreground/12 dark:hover:bg-foreground/12 aria-expanded:bg-foreground/12 max-w-56 min-w-0 shrink rounded-full"
          aria-label={model ? `Model: ${model.name}` : "Model"}
        >
          <span className="truncate">{model ? shortModelName(model.name) : "Model"}</span>
        </Button>
      )}
      {phone ? (
        <Sheet open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            onCloseAutoFocus={focusButton}
            className="rounded-t-sheet max-h-[85dvh] gap-0 px-2 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          >
            <div
              aria-hidden
              className="bg-muted-foreground/30 mx-auto h-1 w-9 shrink-0 rounded-full"
            />
            <SheetTitle className="sr-only">Agent and model</SheetTitle>
            <div className="min-h-0 overflow-y-auto">{menu}</div>
          </SheetContent>
        </Sheet>
      ) : open ? (
        <Popover
          anchor={buttonRef}
          side="top"
          align="start"
          // In short windows, let the menu overlap the button to keep the slider visible.
          coversAnchor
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
