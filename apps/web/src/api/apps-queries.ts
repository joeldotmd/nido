import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConnectedApp, ConnectedAppList } from "@nido/core/content-contract";
import { isRecord } from "@nido/ui";
import { ApiError, apiGet, apiSend } from "./api-client";
import { accessErrorReason } from "./devices-queries";

const APPS_URL = "/v1/apps";
const APPS_KEY = ["connected-apps"] as const;
/** Poll while Settings is open so new requests appear without reopening it. */
const REFRESH_LIST_MS = 5_000;

const isConnectedApp = (value: unknown): value is ConnectedApp =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.name === "string" &&
  (value.runsIn === "local" || value.runsIn === "signed-in") &&
  typeof value.connectedAt === "number" &&
  (value.lastUsedAt === null || typeof value.lastUsedAt === "number") &&
  (value.changes === "off" || value.changes === "asking" || value.changes === "allowed");

const isConnectedAppList = (value: unknown): value is ConnectedAppList =>
  isRecord(value) && Array.isArray(value.apps) && value.apps.every(isConnectedApp);

const isAnything = (_value: unknown): _value is unknown => true;

export function useConnectedApps() {
  return useQuery({
    queryKey: APPS_KEY,
    queryFn: ({ signal }) => apiGet(APPS_URL, isConnectedAppList, { signal }),
    // The API doesn't broadcast changes to the app list.
    staleTime: 0,
    refetchInterval: REFRESH_LIST_MS,
  });
}

export function useRemoveApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: ConnectedApp) =>
      apiSend("DELETE", `${APPS_URL}/${encodeURIComponent(id)}`, {}, isAnything),
    onSuccess: (_answer, removed) => {
      queryClient.setQueryData<ConnectedAppList>(
        APPS_KEY,
        (list) => list && { ...list, apps: list.apps.filter(({ id }) => id !== removed.id) },
      );
      void queryClient.invalidateQueries({ queryKey: APPS_KEY });
    },
  });
}

export function useSetAppChanges() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, allowed }: { id: string; allowed: boolean }) =>
      apiSend("PATCH", `${APPS_URL}/${encodeURIComponent(id)}`, { allowed }, isConnectedApp),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: APPS_KEY });
      // If refetch failed, keep the saved change in the cached list.
      if (queryClient.getQueryState(APPS_KEY)?.status === "success") return;
      queryClient.setQueryData<ConnectedAppList>(
        APPS_KEY,
        (list) =>
          list && { ...list, apps: list.apps.map((app) => (app.id === saved.id ? saved : app)) },
      );
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: APPS_KEY }),
  });
}

export const changeErrorReason = (error: unknown): string =>
  error instanceof ApiError && error.kind === "unreachable"
    ? accessErrorReason(error)
    : "Change not saved.";
