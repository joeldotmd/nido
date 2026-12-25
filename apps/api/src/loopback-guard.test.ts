import Fastify from "fastify";
import { describe, expect, it } from "bun:test";
import { createLoopbackGuard, MAX_LOGGED_HOSTNAMES } from "./loopback-guard.js";

async function guardedApp() {
  const warnings: string[] = [];
  const app = Fastify({ logger: false });
  app.addHook(
    "onRequest",
    createLoopbackGuard([], (line) => warnings.push(line)),
  );
  app.get("/", async () => ({ ok: true }));
  return { app, warnings };
}

describe("loopback guard", () => {
  it("answers in plain words and logs the hint once per refused hostname", async () => {
    const { app, warnings } = await guardedApp();
    for (const headers of [
      { host: "nido.example.com" },
      { host: "nido.example.com:8443" },
      { host: "127.0.0.1:3001", origin: "https://other.example" },
      { host: "127.0.0.1:3001", origin: "https://other.example" },
    ]) {
      const response = await app.inject({ method: "GET", url: "/", headers });
      expect(response.statusCode).toBe(403);
      const body: unknown = JSON.parse(response.body);
      expect(body).toEqual({
        error: {
          code: "forbidden-host",
          message:
            "Nido only accepts requests from the computer it runs on, or from addresses its owner has allowed.",
        },
      });
    }
    expect(warnings).toEqual([
      "Refused a request for nido.example.com. To allow it, add it to `NIDO_TRUSTED_HOSTS`.",
      "Refused a request for other.example. To allow it, add it to `NIDO_TRUSTED_HOSTS`.",
    ]);
  });

  it("logs at most MAX_LOGGED_HOSTNAMES refused hostnames, then one final line", async () => {
    const { app, warnings } = await guardedApp();
    for (let index = 0; index < MAX_LOGGED_HOSTNAMES + 5; index += 1) {
      const response = await app.inject({
        method: "GET",
        url: "/",
        headers: { host: `rebind-${index}.example` },
      });
      expect(response.statusCode).toBe(403);
    }
    expect(warnings).toHaveLength(MAX_LOGGED_HOSTNAMES + 1);
    expect(warnings.at(-1)).toBe("More refused addresses aren't logged.");
  });

  it("logs nothing for allowed requests", async () => {
    const { app, warnings } = await guardedApp();
    const response = await app.inject({
      method: "GET",
      url: "/",
      headers: { host: "localhost:3001" },
    });
    expect(response.statusCode).toBe(200);
    expect(warnings).toEqual([]);
  });
});
