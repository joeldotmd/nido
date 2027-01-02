import type {
  AgentOptionsAnswer,
  AgentSummary,
  FolderCheckAnswer,
  SpeechAnswer,
  SpeechModel,
} from "@nido/chats/contract";
import type { InstallableAgent } from "@nido/chats/screens";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import {
  isAgentListAnswer,
  isAgentOptionsAnswer,
  isSpeechAnswer,
  isThreadListAnswer,
} from "@nido/chats/contract/guards";
import { agentLogos } from "@/assets/agent-logos/agent-logos";
import { ApiError, apiGet } from "./api-client";
import { contentKeys, nestPath } from "./content-queries";
import { retryQuietly } from "./query-client";

/** Chats isn't running: trying again at once won't start it, so the list says so at once. */
export const isChatsNotRunning = (error: unknown): error is ApiError =>
  error instanceof ApiError && error.code === "chats-not-running";

/** The query key of the Nest's chats list. */
export const chatThreadsKey = (nestId: string) =>
  [...contentKeys.nest(nestId), "chats", "threads"] as const;

/** The Nest's chats, newest activity first, as the Chats routes list them. */
export function useChatThreads(nestId: string) {
  return useQuery({
    queryKey: chatThreadsKey(nestId),
    queryFn: ({ signal }) =>
      apiGet(nestPath(nestId, "/chats/threads"), isThreadListAnswer, { signal }),
    retry: (failureCount, error) => !isChatsNotRunning(error) && retryQuietly(failureCount, error),
  });
}

/** A folder of the Nest, as the server names it in a chat (`~/…`), read with `check` and kept. */
export const chatFolderQuery = (
  nestId: string,
  path: string,
  check: (path: string) => Promise<FolderCheckAnswer>,
) =>
  queryOptions({
    queryKey: [...contentKeys.nest(nestId), "chats", "folder", path] as const,
    queryFn: () => check(path),
    retry: false,
    staleTime: Infinity,
  });

/** The agents as the install screens show them, with each one's official logo when Nido has it. */
export function installableAgents(agents: readonly AgentSummary[]): InstallableAgent[] {
  return agents.map((agent) => ({ ...agent, logo: agentLogos[agent.id] ?? null }));
}

/** The query key of the agents list, the same for every Nest. */
export const chatAgentsKey = ["chats", "agents"] as const;

/** The agents Chats knows, with their names and installs. They're the same for every Nest. */
export const chatAgentsQuery = queryOptions({
  queryKey: chatAgentsKey,
  queryFn: ({ signal }) => apiGet("/v1/chats/agents", isAgentListAnswer, { signal }),
  retry: (failureCount, error) => !isChatsNotRunning(error) && retryQuietly(failureCount, error),
  staleTime: Infinity,
});

export function useChatAgents() {
  return useQuery(chatAgentsQuery);
}

export const speechKey = ["chats", "speech"] as const;

/**
 * Another client can install or remove a speech model, so each chat checks the Home's
 * models again when it opens.
 */
export function useSpeech() {
  return useQuery({
    queryKey: speechKey,
    queryFn: ({ signal }) => apiGet("/v1/chats/speech", isSpeechAnswer, { signal }),
    retry: (failureCount, error) => !isChatsNotRunning(error) && retryQuietly(failureCount, error),
    staleTime: 0,
  });
}

/** The model in use, or the first one the Home offers if none is in use. */
export const speechModel = ({ inUse, models }: SpeechAnswer): SpeechModel | null =>
  models.find(({ id }) => id === inUse) ?? models[0] ?? null;

/** Cache key for the models, effort levels, and recent choices available in a chat. */
export const chatOptionsKey = (nestId: string, chatId: string) =>
  [...contentKeys.nest(nestId), "chats", "options", chatId] as const;

/**
 * Look up options by agent ID. The lookup returns null until the options load.
 * Refresh them when the page opens because each turn can change what an agent offers.
 */
export function useAgentOptions(
  agentIds: readonly string[],
): (agentId: string) => AgentOptionsAnswer | null {
  const answers = useQueries({
    queries: agentIds.map((id) => ({
      queryKey: [...chatAgentsKey, id, "options"] as const,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiGet(`/v1/chats/agents/${encodeURIComponent(id)}/options`, isAgentOptionsAnswer, {
          signal,
        }),
      retry: false,
      staleTime: 0,
    })),
  });
  return (agentId) => answers[agentIds.indexOf(agentId)]?.data ?? null;
}
