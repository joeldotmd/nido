import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { messageLine, messageReader, type DropReason, type JsonRpcMessage } from "./messages";
import { StderrTail } from "./stderr-tail";
import { errorCode, groupExists, stopProcessTree } from "./stop";

/** How an agent's program ended. `stopped` is true when the engine stopped it. */
export type AgentExit = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stopped: boolean;
};

/**
 * What the engine logs about an agent's program. Sizes and exit codes only: never a message's
 * text, the agent's stderr, its arguments or its environment.
 */
export type AgentProcessEvent =
  | { event: "chats.agent_process.message_dropped"; reason: DropReason; bytes: number }
  | {
      event: "chats.agent_process.exited";
      code: number | null;
      signal: string | null;
      stopped: boolean;
    };

export type AgentProcessOptions = {
  command: string;
  args: readonly string[];
  /** The folder the agent starts in. */
  cwd: string;
  /** Added to the user's own environment, which the agent gets because its sign-in lives there. */
  env?: Readonly<Record<string, string>>;
  log: (event: AgentProcessEvent) => void;
};

export type AgentProcess = {
  pid: number;
  /**
   * Checked messages from the agent, and messages to it. The pair has the shape of the ACP SDK's
   * `Stream`, so a driver can hand it straight to a connection.
   */
  messages: {
    readable: ReadableStream<JsonRpcMessage>;
    writable: WritableStream<JsonRpcMessage>;
  };
  /** Settles when the program exits, whether it was stopped or died. */
  exited: Promise<AgentExit>;
  /** The last 200 lines the agent wrote to stderr. */
  stderrTail(): string[];
  /** Stops the agent and what it started. Safe to call more than once, and after it died. */
  stop(): Promise<AgentExit>;
};

/**
 * The agent's program didn't start: Chats couldn't spawn it. The message names the program, so it
 * can hold a path, and says why with the system's code when there is one.
 */
export class AgentProgramError extends Error {
  constructor(command: string, reason: string) {
    super(`Unable to start ${command}: ${reason}.`);
  }
}

/** Starts an agent's program on this machine, talking ACP over its stdin and stdout. */
export async function startAgentProcess(options: AgentProcessOptions): Promise<AgentProcess> {
  const child = spawn(options.command, options.args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
    // Its own process group on macOS and Linux, so a stop reaches what it starts too. On Windows
    // `detached` would open a console window instead; `taskkill /T` covers the tree there.
    detached: process.platform !== "win32",
    windowsHide: true,
  });

  // Every listener goes on before the first `await`, so no event is missed.
  let stopping: Promise<AgentExit> | undefined;
  let groupOutlivedAgent = false;
  const exited = new Promise<AgentExit>((resolve) => {
    child.once("exit", (code, signal) => {
      // Checked now, while the group's ID can't have been reused yet (see `stopProcessTree`).
      groupOutlivedAgent = child.pid !== undefined && groupExists(child.pid);
      const exit = { code, signal, stopped: stopping !== undefined };
      options.log({ event: "chats.agent_process.exited", ...exit });
      resolve(exit);
    });
  });
  const tail = new StderrTail();
  child.stderr.on("data", (chunk: Uint8Array) => tail.push(chunk));
  // Writing to an agent that already exited fails with EPIPE. The write's own callback reports it.
  child.stdin.on("error", () => {});

  const pid = await new Promise<number>((resolve, reject) => {
    child.once("spawn", () => {
      if (child.pid !== undefined) return resolve(child.pid);
      child.kill("SIGKILL");
      reject(new AgentProgramError(options.command, "it has no process ID"));
    });
    child.once("error", (error) => {
      // Only the error's code: Node's message can carry the arguments.
      reject(new AgentProgramError(options.command, errorCode(error) ?? "unknown error"));
    });
  });
  // Later errors, such as a failed kill, mustn't crash the engine. `exited` still settles.
  child.on("error", () => {});

  const readable = byteStream(child.stdout).pipeThrough(
    messageReader((reason, bytes) =>
      options.log({ event: "chats.agent_process.message_dropped", reason, bytes }),
    ),
  );

  const writable = new WritableStream<JsonRpcMessage>({
    write: (message) =>
      new Promise((resolve, reject) => {
        child.stdin.write(messageLine(message), (error) =>
          error
            ? reject(new Error("Unable to send a message to the agent: it stopped."))
            : resolve(),
        );
      }),
    close: () => {
      child.stdin.end();
    },
    abort: () => {
      child.stdin.destroy();
    },
  });

  function stop(): Promise<AgentExit> {
    stopping ??= stopProcessTree(child, pid, exited, () => groupOutlivedAgent).then(() => exited);
    return stopping;
  }

  return {
    pid,
    messages: { readable, writable },
    exited,
    stderrTail: () => tail.lines(),
    stop,
  };
}

/** A web stream of the bytes from `source`, which pauses `source` while nobody reads. */
function byteStream(source: Readable): ReadableStream<Uint8Array> {
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      source.on("data", (chunk: Buffer) => {
        if (done) return;
        controller.enqueue(chunk);
        if ((controller.desiredSize ?? 0) <= 0) source.pause();
      });
      const finish = (error?: Error) => {
        if (done) return;
        done = true;
        if (error) controller.error(error);
        else controller.close();
      };
      source.once("end", () => finish());
      source.once("error", finish);
      // A pipe destroyed without `end` still ends the stream, so no reader waits forever.
      source.once("close", () => finish());
    },
    pull() {
      source.resume();
    },
    cancel() {
      done = true;
      source.destroy();
    },
  });
}
