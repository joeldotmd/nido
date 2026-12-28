import type { Device, DeviceCodeStatus, NewDeviceCode } from "@nido/core/content-contract";
import { http, HttpResponse } from "msw";

const HOUR_MS = 60 * 60_000;

export const demoDevices = (now = Date.now()): Device[] => [
  { id: "demo-chrome", browser: "Chrome on Mac", lastUsedAt: now, current: true },
  {
    id: "demo-safari",
    browser: "Safari on iPhone",
    lastUsedAt: now - 2.5 * HOUR_MS,
    current: false,
  },
  {
    id: "demo-firefox",
    browser: "Firefox on Linux",
    lastUsedAt: now - 24 * HOUR_MS - 60_000,
    current: false,
  },
];

const demoCode: NewDeviceCode = {
  id: "demo-code",
  code: "K7QF-2MXW",
  link: "https://nido.example.com/signin#g7Kp2mWx9QbT4vNc8RzLd3Hs6YtJ5uEa1BfMnPiDkVo",
  expiresInMs: 10 * 60_000,
};

/** Demo sign-outs leave the list unchanged. Demo codes always stay pending. */
export const demoDevicesHandlers = [
  http.get("/v1/devices", () => HttpResponse.json({ devices: demoDevices() })),
  http.delete("/v1/devices/:id", () => HttpResponse.json({})),
  http.post("/v1/devices/codes", () => HttpResponse.json(demoCode)),
  http.get("/v1/devices/codes/:id", () =>
    HttpResponse.json({ status: "waiting", codeWorks: true } satisfies DeviceCodeStatus),
  ),
  http.delete("/v1/devices/codes/:id", () => HttpResponse.json({})),
];
