import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildWebApp } from "./nido-servers.js";

// Where the run's build of the Web app is, for the workers: they start after this setup, with its
// environment.
const BUILT = "NIDO_E2E_WEB_BUILD";

/**
 * CI sets `NIDO_E2E_WEB=built` in `scripts/ci.ts` to share one Web build across workers
 * (`fixtures.ts`). Each journey starts a fresh browser that requests every module. Compiling those
 * on demand can consume most of the journey's time on busy machines. By default each worker uses a
 * dev server without a build.
 */
export default async function globalSetup(): Promise<(() => Promise<void>) | undefined> {
  const web = process.env.NIDO_E2E_WEB;
  if (web === undefined || web === "" || web === "dev") return undefined;
  if (web !== "built") {
    throw new Error(`Unable to use NIDO_E2E_WEB="${web}": give dev or built.`);
  }
  const dir = await mkdtemp(join(tmpdir(), "nido-e2e-web-"));
  const outDir = join(dir, "dist");
  await buildWebApp(outDir);
  process.env[BUILT] = outDir;
  return () => rm(dir, { recursive: true, force: true });
}

/** The run's build of the Web app, or null when the journeys use the dev server. */
export function builtWebApp(): string | null {
  return process.env[BUILT] || null;
}
