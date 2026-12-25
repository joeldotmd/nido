import { Button, Popover, Sheet, SheetContent, SheetTitle, UiIcon } from "@nido/ui";
import { useRef, useState } from "react";
import { agentInstalled, type InstallProgress } from "../client/install-view";
import type { AgentSummary } from "../contract";
import { AgentIcon, AgentLogo, InstallRow, type InstallableAgent } from "./AgentInstall";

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

/**
 * The agent a new chat goes to, as a chip beside the folder: the chosen agent's logo and name, or
 * "Agent" before one is chosen. It opens a row of every agent's logo, at full strength when
 * installed and on a dimmed tile when not. An installed one is picked at once; one that isn't can be picked too,
 * and shows its install row under the logos. On a phone they open in a sheet from the bottom. Closing
 * the menu gives the chip the focus back, unless a press outside it has moved the focus elsewhere.
 */
export function AgentMenu({
  agents,
  agent,
  progress,
  onChange,
  onInstall,
  onCancel,
  phone = false,
}: {
  agents: readonly InstallableAgent[];
  /** The chosen agent's ID, or null while there's none. */
  agent: string | null;
  progress(agentId: string): InstallProgress;
  onChange(agent: string): void;
  onInstall(agentId: string): void;
  onCancel(agentId: string): void;
  /** Whether the screen is a phone's, where the menu is a sheet from the bottom. */
  phone?: boolean;
}) {
  const chipRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // An agent that isn't installed, picked in the menu, whose install row shows under the logos.
  const [installing, setInstalling] = useState<string | null>(null);
  const chosen = agents.find(({ id }) => id === agent) ?? null;
  const shown = agents.find(({ id }) => id === installing) ?? null;
  const close = () => {
    // The menu goes with the focus inside it, which would drop the focus to the page.
    const focused = document.activeElement;
    const inMenu =
      focused === null || focused === document.body || menuRef.current?.contains(focused);
    setOpen(false);
    setInstalling(null);
    if (inMenu && !phone) chipRef.current?.focus();
  };
  const focusChip = (event: Event) => {
    event.preventDefault();
    chipRef.current?.focus();
  };
  const pick = (each: InstallableAgent) => {
    if (agentInstalled(each)) {
      onChange(each.id);
      close();
    } else {
      setInstalling(each.id);
    }
  };
  const menu = (
    <div ref={menuRef} className="flex flex-col">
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
    </div>
  );
  return (
    <>
      <Button
        ref={chipRef}
        variant="ghost"
        size="sm"
        className="text-muted-foreground max-w-56"
        aria-label="Agent and model"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {chosen !== null ? <AgentIcon agent={chosen} /> : null}
        <span className="truncate">{chosen?.name ?? "Agent"}</span>
        <UiIcon icon="ui.dropdown.indicator" />
      </Button>
      {phone ? (
        <Sheet open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            onCloseAutoFocus={focusChip}
            className="rounded-t-sheet gap-0 px-2 pt-3 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          >
            <div aria-hidden className="bg-muted-foreground/30 mx-auto h-1 w-9 rounded-full" />
            <SheetTitle className="sr-only">Agent and model</SheetTitle>
            {menu}
          </SheetContent>
        </Sheet>
      ) : open ? (
        <Popover
          anchor={chipRef}
          side="top"
          onClose={close}
          aria-label="Agent and model"
          className="flex w-max max-w-[min(500px,calc(100vw-20px))] min-w-[min(360px,calc(100vw-20px))] flex-col"
        >
          {menu}
        </Popover>
      ) : null}
    </>
  );
}
