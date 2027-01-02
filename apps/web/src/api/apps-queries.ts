import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ConnectedApp, ConnectedAppList } from "@nido/core/content-contract";
import { isRecord } from "@nido/ui";
import { apiGet, apiSend } from "./api-client";

const APPS_URL = "/v1/apps";
const APPS_KEY = ["connected-apps"] as const;
const REFRESH_LIST_MS = 60_000;

const isConnectedApp = (value: unknown): value is ConnectedApp =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.name === "string" &&
  (value.runsIn === "local" || value.runsIn === "signed-in") &&
  typeof value.connectedAt === "number" &&
  (value.lastUsedAt === null || typeof value.lastUsedAt === "number");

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
