import { progressFrom, type InstallProgress } from "@nido/chats/client";
import { isAgentInstallAnswer, isAgentInstallEvent } from "@nido/chats/contract/guards";
import { toast } from "@nido/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { apiSend } from "./api-client";
import { chatAgentsKey, chatAgentsQuery } from "./chats-queries";
import { useDataSource } from "./data-source";
import { followEventStream, parseEventData } from "./event-stream";

// The agents' installs as this window knows them, from the Home's install events: one store for
// every screen that shows an install row, fed by the one stream `useAgentInstallEvents` follows.

let progress: Readonly<Record<string, InstallProgress>> = {};
const listeners = new Set<() => void>();

function setProgress(agentId: string, next: InstallProgress): void {
  progress = { ...progress, [agentId]: next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const none: InstallProgress = { kind: "none" };

/** Each agent's install progress, read anew as it changes. */
export function useInstallProgress(): (agentId: string) => InstallProgress {
  const current = useSyncExternalStore(subscribe, () => progress);
  return (agentId) => current[agentId] ?? none;
}

/** For tests and stories: forgets every install. */
export function resetInstallProgress(): void {
  progress = {};
  for (const listener of listeners) listener();
}

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * Follows the Home's install events while the page shows, unless the data source isn't live. Each
 * step goes to the store; the end loads the agents list again, and an install another agent asked
 * for shows a toast. A stream that opens forgets the installs it thinks are running, as it sends
 * each running one's latest step anew, and loads the list again: an install may have ended, or
 * another window or an agent installed one, while this page was hidden and followed nothing.
 */
export function useAgentInstallEvents(): void {
  const { liveChanges } = useDataSource();
  const queryClient = useQueryClient();
  const visible = useSyncExternalStore(
    subscribeToVisibility,
    () => document.visibilityState !== "hidden",
  );
  useEffect(() => {
    if (!liveChanges || !visible || typeof EventSource === "undefined") return;
    const stream = followEventStream("/v1/chats/agents/events", {
      onOpen: () => {
        const running = Object.entries(progress).filter(([, each]) => each.kind === "running");
        for (const [agentId] of running) setProgress(agentId, none);
        void queryClient.invalidateQueries({ queryKey: chatAgentsKey });
      },
      events: {
        install: (data) => {
          const event = parseEventData(data);
          if (!isAgentInstallEvent(event)) return;
          const previous = progress[event.agentId] ?? none;
          setProgress(event.agentId, progressFrom(event, Date.now(), previous));
          if (event.type !== "install-ended") return;
          void queryClient.invalidateQueries({ queryKey: chatAgentsKey });
          if (event.end.kind === "installed" && event.askedBy === "agent") {
            // A window that hasn't shown a chat yet loads the list for the agent's name.
            queryClient.ensureQueryData(chatAgentsQuery).then(
              ({ agents }) => {
                const name = agents.find(({ id }) => id === event.agentId)?.name;
                if (name !== undefined) {
                  toast.add({ title: `${name} was installed by another agent.` });
                }
              },
              () => {},
            );
          }
        },
      },
    });
    return () => stream.close();
  }, [liveChanges, visible, queryClient]);
}

/** The server's own sentence for a refused request, or null when it gave none. */
function reasonOf(error: unknown): string | null {
  return error instanceof Error && error.message !== "" ? error.message : null;
}

const installPath = (agentId: string) => `/v1/chats/agents/${encodeURIComponent(agentId)}/install`;

/**
 * Installs `agentId`, marked as asked for on Nido's screens. It shows as started at once; the
 * events carry the rest. A refusal, such as a missing program, shows the server's sentence.
 */
export function useAgentInstallActions() {
  const queryClient = useQueryClient();
  return {
    install(agentId: string) {
      setProgress(agentId, {
        kind: "running",
        step: { kind: "finding-version" },
        startedAt: Date.now(),
      });
      apiSend("POST", installPath(agentId), { fromScreen: true }, isAgentInstallAnswer).then(
        ({ adapter }) => {
          // The server answers once the install downloads or has ended. One that found the version
          // in place sends no event, and one that ended before downloading may have sent its end
          // while this window wasn't following: the step this window showed ends here, unless an
          // event has replaced it.
          const shown = progress[agentId];
          if (
            adapter.state !== "installing" &&
            shown?.kind === "running" &&
            shown.step.kind === "finding-version"
          ) {
            setProgress(agentId, none);
          }
          void queryClient.invalidateQueries({ queryKey: chatAgentsKey });
        },
        (error: unknown) => {
          const message = reasonOf(error);
          const text = message ?? "Unable to install: unknown error";
          setProgress(agentId, { kind: "refused", message: text });
        },
      );
    },
    cancel(agentId: string) {
      // The install's end event says it stopped; a cancel that fails leaves Cancel to press again.
      apiSend("DELETE", installPath(agentId), {}, isAgentInstallAnswer).catch(() => {});
    },
  };
}
