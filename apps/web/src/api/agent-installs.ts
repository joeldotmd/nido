import { progressFrom, type InstallProgress } from "@nido/chats/client";
import {
  isAgentInstallAnswer,
  isAgentInstallEvent,
  isSpeechInstallEvent,
} from "@nido/chats/contract/guards";
import { toast } from "@nido/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { apiSend } from "./api-client";
import { favoritesKey, followFavorites } from "./chat-favorites";
import { chatAgentsKey, chatAgentsQuery, speechKey } from "./chats-queries";
import { useDataSource } from "./data-source";
import { followEventStream, parseEventData } from "./event-stream";
import { createInstallStore, refusalText } from "./install-store";
import {
  followSpeechInstall,
  forgetRunningSpeechInstalls,
  resetSpeechInstallProgress,
} from "./speech-installs";

const none: InstallProgress = { kind: "none" };
const store = createInstallStore<InstallProgress>(none);

export const useInstallProgress = store.use;

/** For tests and stories: forgets every install. */
export function resetInstallProgress(): void {
  store.reset();
  resetSpeechInstallProgress();
}

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * Visible windows follow agent and speech model installs on the same live stream.
 * On reconnect, refresh both lists to catch installs and removals the hidden page missed.
 * The stream replays the latest step for each install still running.
 * Show a toast when another agent successfully installs an agent.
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
        store.forgetRunning();
        forgetRunningSpeechInstalls();
        void queryClient.invalidateQueries({ queryKey: chatAgentsKey });
        void queryClient.invalidateQueries({ queryKey: speechKey });
        void queryClient.invalidateQueries({ queryKey: favoritesKey });
      },
      events: {
        favorites: (data) => followFavorites(queryClient, parseEventData(data)),
        install: (data) => {
          const event = parseEventData(data);
          if (!isAgentInstallEvent(event)) return;
          store.set(event.agentId, progressFrom(event, Date.now(), store.get(event.agentId)));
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
        "speech-install": (data) => {
          const event = parseEventData(data);
          if (!isSpeechInstallEvent(event)) return;
          followSpeechInstall(event);
          if (event.type !== "install-step") {
            void queryClient.invalidateQueries({ queryKey: speechKey });
          }
        },
      },
    });
    return () => stream.close();
  }, [liveChanges, visible, queryClient]);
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
      store.set(agentId, {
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
          const shown = store.get(agentId);
          if (
            adapter.state !== "installing" &&
            shown.kind === "running" &&
            shown.step.kind === "finding-version"
          ) {
            store.set(agentId, none);
          }
          void queryClient.invalidateQueries({ queryKey: chatAgentsKey });
        },
        (error: unknown) => {
          store.set(agentId, { kind: "refused", message: refusalText(error) });
        },
      );
    },
    cancel(agentId: string) {
      // The install's end event says it stopped; a cancel that fails leaves Cancel to press again.
      apiSend("DELETE", installPath(agentId), {}, isAgentInstallAnswer).catch(() => {});
    },
  };
}
