#!/usr/bin/env bun
import { parseTrustedHosts, requireHomePath } from "@nido/core";
import { parseApiArgs } from "./api-args.js";
import { createApiApp } from "./app.js";
import { sweepUploadsAtStart } from "./upload-leftovers.js";

async function main(): Promise<void> {
  const { port, webAppPath } = parseApiArgs(process.argv.slice(2), process.env);

  // The same lookup as the CLI: the saved Home.
  const homePath = await requireHomePath({ env: process.env });

  await sweepUploadsAtStart(homePath, (line) => console.log(line));

  const trustedHosts = parseTrustedHosts(process.env.NIDO_TRUSTED_HOSTS);
  const app = await createApiApp({ homePath, trustedHosts, webAppPath });
  await app.listen({ host: "127.0.0.1", port });
  console.log(`Home: ${homePath}`);
  console.log(`Nido API listening on http://127.0.0.1:${port}`);
  if (webAppPath !== undefined) console.log(`Web app: http://127.0.0.1:${port}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
