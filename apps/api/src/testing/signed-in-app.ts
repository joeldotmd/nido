import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProgramKey } from "@nido/core";
import type { FastifyInstance, InjectOptions } from "fastify";
import { createApiApp, type CreateApiAppOptions } from "../app.js";

/** The API with a sign-in of its own, whose requests carry the key Nido's programs use. */
export async function createSignedInApp(options: CreateApiAppOptions): Promise<FastifyInstance> {
  const accessFolder = await mkdtemp(join(tmpdir(), "nido-access-"));
  // Clean up at exit even if the test never closes the app.
  process.once("exit", () => rmSync(accessFolder, { recursive: true, force: true }));
  const app = await createApiApp({ ...options, accessFolder });
  const authorization = `Bearer ${await readProgramKey(accessFolder)}`;
  const inject = app.inject.bind(app) as (request: InjectOptions) => ReturnType<typeof app.inject>;
  app.inject = ((given: InjectOptions | string) => {
    const request = typeof given === "string" ? { url: given } : given;
    return inject({ ...request, headers: { authorization, ...request.headers } });
  }) as typeof app.inject;
  app.server.prependListener("request", (request) => {
    request.headers.authorization ??= authorization;
  });
  app.addHook("onClose", () => rm(accessFolder, { recursive: true, force: true }));
  return app;
}
