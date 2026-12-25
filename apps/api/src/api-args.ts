import { parseArgs } from "node:util";

export type ApiArgs = {
  port: number;
  /** The built Web app to serve, from `--web-app`. */
  webAppPath?: string;
};

const DEFAULT_PORT = 3001;

function parsePort(value: string, name: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer between 1 and 65535`);
  }
  return port;
}

/**
 * Reads the API's command line: `--port <n>` (else `NIDO_API_PORT`, else 3001) and
 * `--web-app <folder>`. Throws on an unknown option or a bad port.
 */
export function parseApiArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): ApiArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: { port: { type: "string" }, "web-app": { type: "string" } },
    strict: true,
    allowPositionals: false,
  });
  const port =
    values.port !== undefined
      ? parsePort(values.port, "--port")
      : env.NIDO_API_PORT !== undefined
        ? parsePort(env.NIDO_API_PORT, "NIDO_API_PORT")
        : DEFAULT_PORT;
  return values["web-app"] === undefined ? { port } : { port, webAppPath: values["web-app"] };
}
