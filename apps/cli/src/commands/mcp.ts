import { resolveHomePath } from "@nido/core";
import { trustedHostsHere } from "./web.js";

const NOTHING_STARTED =
  "Nothing started. An app starts this command for you. Run `nido mcp --help` to see how to connect one.";

/** The server runs in the CLI process and exits when the app disconnects. */
export async function runMcp(version: string): Promise<void> {
  if (process.stdin.isTTY) {
    console.log(NOTHING_STARTED);
    return;
  }
  // Only this command needs the MCP package.
  const { serveMcp } = await import("@nido/mcp");
  await serveMcp({
    version,
    folder: process.cwd(),
    findHome: () => resolveHomePath({ env: process.env }),
    trustedHosts: () => trustedHostsHere(process.env),
  });
}
