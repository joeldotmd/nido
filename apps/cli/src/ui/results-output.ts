import { fileErrorCode, isPermissionError } from "@nido/core";
import { getCliIcons, iconValue, type CliIconMode } from "./icons.js";
import { danger } from "./style.js";

export type ResultsOutput = {
  print: (line: string) => void;
  write: (content: string | Uint8Array) => void;
  /** Aborts on the first write error. */
  closed: AbortSignal;
};

function writeProblem(error: unknown): string {
  if (fileErrorCode(error) === "ENOSPC") return "Unable to write the results: the disk is full.";
  if (isPermissionError(error)) return "Unable to write the results: permission denied.";
  return "Unable to write the results.";
}

/**
 * Write directly to stdout because `console.log` hides write errors.
 * Ignore closed pipes. Report other errors once and set exit code 1.
 */
export function resultsOutput(
  iconMode: CliIconMode = "auto",
  {
    output = process.stdout,
    printError = (line) => console.error(line),
    setExitCode = (code) => {
      process.exitCode = code;
    },
  }: {
    output?: NodeJS.WritableStream;
    printError?: (line: string) => void;
    setExitCode?: (code: number) => void;
  } = {},
): ResultsOutput {
  const closed = new AbortController();
  output.on("error", (error: unknown) => {
    // Queued writes can fail too.
    if (closed.signal.aborted) return;
    closed.abort();
    if (fileErrorCode(error) === "EPIPE") return;
    printError(danger(iconValue(getCliIcons(iconMode).warning, writeProblem(error))));
    setExitCode(1);
  });
  const write = (content: string | Uint8Array) => {
    if (!closed.signal.aborted) output.write(content);
  };
  return { print: (line) => write(`${line}\n`), write, closed: closed.signal };
}
