import { Button, cn, Tooltip, TooltipContent, TooltipTrigger, UiIcon } from "@nido/ui";
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  agentInstalled,
  installView,
  type InstallLine,
  type InstallProgress,
  type InstallView,
} from "../client/install-view";
import type { AgentSummary } from "../contract";

// The pieces of an agent's install, shared by the empty chat's card, the agent menu and the row
// above a chat's message box: the agent's logo, and its install row.

/** An agent's official logo file, in its owner's version for a light and for a dark background. */
export type AgentLogoFiles = { light: string; dark: string };

/** An agent as the install screens show it, with its owner's logo files when Nido has them. */
export type InstallableAgent = AgentSummary & { logo: AgentLogoFiles | null };

/**
 * How every install screen draws an agent's mark: its owner's logo file as it is, the light or the
 * dark one to match the theme, or Nido's own neutral mark when there's no official file. A logo is
 * never recolored, faded or given effects, and keeps its proportions; `className` sets the box it
 * fits in. Whether an agent is installed shows on its tile (`AgentTile`), never on the logo.
 */
export function AgentIcon({ agent, className }: { agent: InstallableAgent; className?: string }) {
  if (agent.logo === null) {
    return <UiIcon icon="ui.projection.chats" className={className} />;
  }
  const image = "size-full object-contain";
  return (
    <span
      aria-hidden
      data-slot="agent-icon"
      className={cn("inline-flex size-4 shrink-0", className)}
    >
      <img src={agent.logo.light} alt="" draggable={false} className={cn(image, "dark:hidden")} />
      <img
        src={agent.logo.dark}
        alt=""
        draggable={false}
        className={cn(image, "hidden dark:block")}
      />
    </span>
  );
}

/**
 * An agent's mark on its square tile, with clear space around it. `dimmed` is the look of an
 * agent that isn't installed: a dimmed tile with a dashed edge, the mark itself unchanged. Only
 * this component knows that look.
 */
function AgentTile({
  agent,
  dimmed,
  className,
  iconClassName,
}: {
  agent: InstallableAgent;
  dimmed: boolean;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span
      data-slot="agent-tile"
      data-dimmed={dimmed || undefined}
      className={cn(
        "rounded-choice-card flex shrink-0 items-center justify-center border",
        dimmed ? "bg-muted/40 border-dashed" : "bg-background",
        className,
      )}
    >
      <AgentIcon agent={agent} className={iconClassName} />
    </span>
  );
}

/** Agent tiles and the Favorites button share these classes. */
const tile =
  "focus-visible:ring-ring/50 rounded-choice-card shrink-0 outline-none focus-visible:ring-(length:--focus-ring-width)";
const selectedTile =
  "border-primary bg-primary/10 ring-primary/25 ring-(length:--focus-ring-width)";

const tileSize =
  "size-[calc(var(--control-height)+var(--size-unit)*5)] max-sm:min-h-(--touch-target-size) max-sm:min-w-(--touch-target-size)";

/**
 * An agent's logo on its tile, as a button named by the agent and described as installed or not;
 * its name shows when it's pointed at or has the keyboard. `dimmed` dims the tile, as the agent
 * menu shows an agent that isn't installed.
 */
export function AgentLogo({
  agent,
  selected,
  dimmed = false,
  onSelect,
}: {
  agent: InstallableAgent;
  selected: boolean;
  dimmed?: boolean;
  onSelect(): void;
}) {
  const describedBy = useId();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={agent.name}
          aria-describedby={describedBy}
          aria-pressed={selected}
          onClick={onSelect}
          className={tile}
        >
          <AgentTile
            agent={agent}
            dimmed={dimmed}
            className={cn(tileSize, selected && selectedTile)}
            iconClassName="size-7"
          />
          <span id={describedBy} hidden>
            {agentInstalled(agent) ? "Installed" : "Not installed"}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{agent.name}</TooltipContent>
    </Tooltip>
  );
}

/** The first button in the agent row gets focus when the menu opens. */
export function FavoritesButton({ selected, onSelect }: { selected: boolean; onSelect(): void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Favorites"
          aria-pressed={selected}
          onClick={onSelect}
          className={cn(
            tile,
            tileSize,
            "flex items-center justify-center border",
            selected ? selectedTile : "hover:bg-accent border-transparent",
          )}
        >
          <UiIcon icon="ui.action.favorite" size={24} />
        </button>
      </TooltipTrigger>
      <TooltipContent>Favorites</TooltipContent>
    </Tooltip>
  );
}

/** Text with `code` spans for the parts between backticks, as the server's sentences have them. */
function WithCode({ text }: { text: string }) {
  const parts = text.split("`");
  // An odd backtick has no partner: the text stays as it is.
  if (parts.length % 2 === 0) return text;
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="font-mono text-[0.92em]">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

function LineMark({ kind }: { kind: InstallLine["kind"] }) {
  switch (kind) {
    case "done":
      return <UiIcon icon="ui.chats.step.done" className="text-status-success-foreground" />;
    case "error":
      return <UiIcon icon="ui.status.error" className="text-status-error-foreground" />;
    case "working":
      return (
        <span
          aria-hidden
          className="border-muted-foreground/30 border-t-primary size-3.5 shrink-0 animate-spin rounded-full border-2"
        />
      );
    case "plain":
      return null;
  }
}

/** Screen readers announce “Downloading” once and skip the changing numbers. */
export function LineCount({ line }: { line: InstallLine | undefined }) {
  return line?.count === undefined ? null : <span aria-live="off"> {line.count}</span>;
}

/** The seconds' timer: a new time each second while the install runs. */
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

/**
 * The agent's install row: its name, its state under it, the one button at the end of the row
 * (Install, Cancel or Try again), and the steps or the reason below. `withLogo` puts the agent's
 * logo before its name, as the row above a chat's message box has it. Each step and the end are
 * read out as they come.
 */
export function InstallRow({
  agent,
  progress,
  withLogo = false,
  onInstall,
  onCancel,
}: {
  agent: InstallableAgent;
  progress: InstallProgress;
  withLogo?: boolean;
  onInstall(): void;
  onCancel(): void;
}) {
  const now = useNow(progress.kind === "running");
  return (
    <InstallRowLayout
      name={agent.name}
      mark={
        withLogo ? (
          <AgentTile
            agent={agent}
            dimmed={!agentInstalled(agent)}
            className="size-[calc(var(--control-height)+var(--size-unit)*2)]"
            iconClassName="size-6"
          />
        ) : null
      }
      view={installView(agent, progress, now)}
      onInstall={onInstall}
      onCancel={onCancel}
    />
  );
}

/** Agent installs and the dictation card share this layout. */
export function InstallRowLayout({
  name,
  mark = null,
  view,
  onInstall,
  onCancel,
}: {
  name: string;
  mark?: ReactNode;
  view: InstallView;
  onInstall(): void;
  onCancel(): void;
}) {
  const action = view.action;
  return (
    <div className="flex flex-col gap-2.5" data-slot="install-row">
      <div className="flex items-center gap-3">
        {mark}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-card-title truncate font-semibold">{name}</span>
          {view.status !== null ? (
            <span className="text-muted-foreground text-card-description">{view.status}</span>
          ) : null}
        </div>
        {action !== null ? (
          <Button
            size="sm"
            variant={action.kind === "cancel" ? "outline" : "default"}
            className="shrink-0 px-4"
            onClick={action.kind === "cancel" ? onCancel : onInstall}
          >
            {action.label}
          </Button>
        ) : null}
      </div>
      <ul role="status" className="text-card-description flex flex-col gap-2 empty:hidden">
        {view.lines.map((line, index) => (
          <li
            // Using the changing download text as the key would restart the spinner.
            key={index}
            className={cn(
              "flex items-start gap-2",
              line.kind === "done" && "text-muted-foreground",
            )}
          >
            {line.kind !== "plain" ? (
              <span className="flex h-[1.4em] shrink-0 items-center">
                <LineMark kind={line.kind} />
              </span>
            ) : null}
            <span className="min-w-0 break-words">
              <WithCode text={line.text} />
              <LineCount line={line} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The empty chat's card while no agent is installed: "Available agents", the supported agents as
 * logos in one row, and the chosen one's install row under them.
 */
export function AgentsCard({
  agents,
  selected,
  progress,
  onSelect,
  onInstall,
  onCancel,
}: {
  agents: readonly InstallableAgent[];
  /** The chosen agent's ID, or null before one is chosen. */
  selected: string | null;
  progress(agentId: string): InstallProgress;
  onSelect(agentId: string): void;
  onInstall(agentId: string): void;
  onCancel(agentId: string): void;
}) {
  const headingId = useId();
  const chosen = agents.find(({ id }) => id === selected) ?? null;
  return (
    <section
      aria-labelledby={headingId}
      className="bg-card text-card-foreground shadow-nido-card rounded-card mx-auto flex w-full max-w-[456px] flex-col gap-4 border p-5"
    >
      <div className="flex flex-col items-center gap-1 text-center">
        <h2 id={headingId} className="text-card-title font-semibold">
          Available agents
        </h2>
        <p className="text-muted-foreground text-card-description">
          Install an agent to get started.
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {agents.map((agent) => (
          <AgentLogo
            key={agent.id}
            agent={agent}
            selected={agent.id === selected}
            onSelect={() => onSelect(agent.id)}
          />
        ))}
      </div>
      {chosen !== null ? (
        <div className="border-t pt-4">
          <InstallRow
            agent={chosen}
            progress={progress(chosen.id)}
            onInstall={() => onInstall(chosen.id)}
            onCancel={() => onCancel(chosen.id)}
          />
        </div>
      ) : null}
    </section>
  );
}

/**
 * The chat's agent's install row in a card above the message box, with the agent's logo, while
 * its adapter is missing or being installed. It's named by the agent.
 */
export function AgentInstallCard({
  agent,
  progress,
  onInstall,
  onCancel,
}: {
  agent: InstallableAgent;
  progress: InstallProgress;
  onInstall(): void;
  onCancel(): void;
}) {
  return (
    <section
      aria-label={agent.name}
      className="bg-card text-card-foreground shadow-nido-card rounded-card mx-auto mb-2 w-full max-w-[456px] border p-3"
    >
      <InstallRow
        agent={agent}
        progress={progress}
        withLogo
        onInstall={onInstall}
        onCancel={onCancel}
      />
    </section>
  );
}
