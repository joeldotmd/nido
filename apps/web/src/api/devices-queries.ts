import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  Device,
  DeviceCodeStatus,
  DeviceList,
  NewDeviceCode,
} from "@nido/core/content-contract";
import { isRecord } from "@nido/ui";
import { ApiError, apiGet, apiSend } from "./api-client";

const DEVICES_URL = "/v1/devices";
const CODES_URL = `${DEVICES_URL}/codes`;
const DEVICES_KEY = ["devices"] as const;
const CHECK_CODE_MS = 2_000;
const REFRESH_LIST_MS = 60_000;

const isDevice = (value: unknown): value is Device =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.browser === "string" &&
  typeof value.lastUsedAt === "number" &&
  typeof value.current === "boolean";

const isDeviceList = (value: unknown): value is DeviceList =>
  isRecord(value) && Array.isArray(value.devices) && value.devices.every(isDevice);

const isNewDeviceCode = (value: unknown): value is NewDeviceCode =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.code === "string" &&
  (value.link === null || typeof value.link === "string") &&
  typeof value.expiresInMs === "number";

const isDeviceCodeStatus = (value: unknown): value is DeviceCodeStatus =>
  isRecord(value) &&
  ((value.status === "waiting" && typeof value.codeWorks === "boolean") ||
    value.status === "ended" ||
    (value.status === "used" && typeof value.browser === "string"));

const isAnything = (_value: unknown): _value is unknown => true;

export const accessErrorReason = (error: unknown): string =>
  error instanceof ApiError && error.kind === "unreachable"
    ? "Unable to connect to the server."
    : "Unknown error.";

export function useDevices() {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: ({ signal }) => apiGet(DEVICES_URL, isDeviceList, { signal }),
    // The API doesn't broadcast changes to the device list.
    staleTime: 0,
    refetchInterval: REFRESH_LIST_MS,
  });
}

export function useRefreshDevices() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: DEVICES_KEY });
}

export function useSignOutDevice() {
  const refresh = useRefreshDevices();
  return useMutation({
    mutationFn: ({ id }: Device) =>
      apiSend("DELETE", `${DEVICES_URL}/${encodeURIComponent(id)}`, {}, isAnything),
    onSuccess: (_answer, { current }) => {
      if (!current) refresh();
    },
  });
}

export type MadeDeviceCode = NewDeviceCode & { expiresAt: number };

/** Use the remaining time because the browser and server clocks may differ. */
export async function makeDeviceCode(): Promise<MadeDeviceCode> {
  const made = await apiSend("POST", CODES_URL, {}, isNewDeviceCode);
  return { ...made, expiresAt: Date.now() + made.expiresInMs };
}

export function useDeviceCodeStatus(id: string | undefined) {
  return useQuery({
    queryKey: [...DEVICES_KEY, "code", id],
    queryFn: ({ signal }) =>
      apiGet(`${CODES_URL}/${encodeURIComponent(id ?? "")}`, isDeviceCodeStatus, { signal }),
    enabled: id !== undefined,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.data === undefined || state.data.status === "waiting" ? CHECK_CODE_MS : false,
  });
}

/** If cancellation fails, the code still expires 10m after creation. */
export function endDeviceCode(id: string): void {
  void apiSend("DELETE", `${CODES_URL}/${encodeURIComponent(id)}`, {}, isAnything, {
    keepalive: true,
  }).catch(() => undefined);
}
