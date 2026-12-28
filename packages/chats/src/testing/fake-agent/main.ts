// The fake agent's program: `bun main.ts <script> [--v1-only] [--refuse-second-initialize]
// [--sessions=<folder>] [--no-resume] [--no-load] [--prompt-picks-script] [--images]
// [--refuse-new-session=<how>]`. It speaks ACP over
// stdin and stdout, in the version the client asks for (1 or 2), or only in version 1 with
// `--v1-only`, and plays the script in every turn. With `--prompt-picks-script`, a prompt that is
// a script's name plays that script instead, so chats sharing the program can each play their own.
// With `--sessions`, it saves its sessions in that folder and picks them up again;
// `--no-resume` and `--no-load` take those ways away in version 1. With `--refuse-new-session`, it
// refuses every new session in one of the ways Claude Code's adapter does (`newSessionRefusal`).
// With `--images`, it tells the client it accepts images in prompts.
// It exits when stdin closes, or with code
// 64 for a script or flag it doesn't know. With `NIDO_FAKE_AGENT_TRACE=1`, it writes
// each message's method and ID to stderr, so a stuck test can show how far a turn got.
import {
  agentProtocolRouter,
  ndJsonStream,
  type AnyMessage,
  type Stream,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { fakeAgentScripts, isFakeAgentScript, isNewSessionRefusal } from "./scripts";
import { fakeAgentV1 } from "./v1";
import { fakeAgentV2 } from "./v2";

const tracing = process.env.NIDO_FAKE_AGENT_TRACE === "1";

/**
 * Stdout as a web stream. Each write settles when `process.stdout` has taken the bytes, as its
 * callback says, so a turn's last messages leave before anything else happens to the stream.
 */
const stdout = new WritableStream<Uint8Array>({
  write: (chunk) =>
    new Promise((resolve, reject) => {
      process.stdout.write(chunk, (error) => {
        if (tracing) {
          const result = error ? `failed: ${error.message}` : `${chunk.length} bytes`;
          process.stderr.write(`fake agent wrote ${result}\n`);
        }
        if (error) reject(error);
        else resolve();
      });
    }),
});

/**
 * Stdin as a web stream, fed by its `data` events, which the engine's own test program uses on
 * every platform. It ends when stdin closes.
 */
const stdin = new ReadableStream<Uint8Array>({
  start(controller) {
    process.stdin.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
    process.stdin.once("end", () => controller.close());
  },
});

/** `stream`, writing a line to stderr for each message that passes, when tracing is on. */
function traced(stream: Stream): Stream {
  if (!tracing) return stream;
  const trace = (direction: string) =>
    new TransformStream<AnyMessage, AnyMessage>({
      transform(message, controller) {
        const method = "method" in message ? message.method : "answer";
        const id = "id" in message ? ` ${message.id}` : "";
        const failed = "error" in message ? " error" : "";
        process.stderr.write(`fake agent ${direction} ${method}${id}${failed}\n`);
        controller.enqueue(message);
      },
    });
  const out = trace("sent");
  void out.readable
    .pipeTo(stream.writable)
    .catch((error: unknown) =>
      process.stderr.write(`fake agent output failed: ${String(error)}\n`),
    );
  return { readable: stream.readable.pipeThrough(trace("got")), writable: out.writable };
}

const knownFlags = new Set([
  "--v1-only",
  "--refuse-second-initialize",
  "--no-resume",
  "--no-load",
  "--prompt-picks-script",
  "--images",
]);
const [name = "", ...flags] = process.argv.slice(2);
const valued = (flag: string) =>
  flag.startsWith("--sessions=") || flag.startsWith("--refuse-new-session=");
const unknownFlag = flags.find((flag) => !knownFlags.has(flag) && !valued(flag));
const store =
  flags.find((flag) => flag.startsWith("--sessions="))?.slice("--sessions=".length) || null;
const refusal = flags
  .find((flag) => flag.startsWith("--refuse-new-session="))
  ?.slice("--refuse-new-session=".length);
const refuseNewSession = refusal !== undefined && isNewSessionRefusal(refusal) ? refusal : null;
if (!isFakeAgentScript(name)) {
  process.stderr.write(`fake agent: no script named "${name}"\n`, () => process.exit(64));
} else if (unknownFlag !== undefined || (refusal !== undefined && refuseNewSession === null)) {
  process.stderr.write(`fake agent: no flag named "${unknownFlag ?? refusal}"\n`, () =>
    process.exit(64),
  );
} else {
  const script = fakeAgentScripts[name];
  const images = flags.includes("--images");
  const steps = flags.includes("--prompt-picks-script")
    ? (prompt: string) => (isFakeAgentScript(prompt) ? fakeAgentScripts[prompt] : script)
    : script;
  const router = agentProtocolRouter().withV1(
    fakeAgentV1(steps, {
      refuseSecondInitialize: flags.includes("--refuse-second-initialize"),
      store,
      resume: !flags.includes("--no-resume"),
      load: !flags.includes("--no-load"),
      refuseNewSession,
      images,
    }),
  );
  // Without version 2, the router answers a version 2 `initialize` with version 1.
  if (!flags.includes("--v1-only"))
    router.withV2(fakeAgentV2(steps, store, refuseNewSession, images));
  const connection = router.connect(traced(ndJsonStream(stdout, stdin)));
  await connection.closed;
  process.exit(0);
}
