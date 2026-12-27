// Transcribe one clip at a time in a separate process so a native crash leaves Chats running.
// Keep audio and transcripts in memory and never log them.
import {
  DecodeRequestSchema,
  linesOf,
  SpeechStartSchema,
  type SpeechMessage,
} from "./process-messages";
import { loadModel, loadRuntime } from "./runtime";

function send(message: SpeechMessage): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const start = SpeechStartSchema.parse(JSON.parse(process.argv[2] ?? ""));

const queue: string[] = [];
let wake = () => {};
// Read stdin independently so we can exit when the service closes the pipe or dies.
void (async () => {
  for await (const line of linesOf(Bun.stdin.stream())) {
    queue.push(line);
    wake();
  }
  process.exit(0);
})();

const decode = await loadModel(
  loadRuntime(start.runtimeFolder, start.main),
  start,
  start.modelFolder,
);
send({ type: "ready" });

for (;;) {
  const line = queue.shift();
  if (line === undefined) {
    await new Promise<void>((resolve) => (wake = resolve));
    continue;
  }
  const { id, sound } = DecodeRequestSchema.parse(JSON.parse(line));
  const started = performance.now();
  try {
    const text = await decode(samplesOf(sound));
    send({ type: "text", id, text, ms: performance.now() - started });
  } catch {
    send({ type: "failed", id });
  }
}

function samplesOf(sound: string): Float32Array {
  const bytes = Buffer.from(sound, "base64");
  const samples = new Float32Array(Math.floor(bytes.length / 2));
  for (let at = 0; at < samples.length; at += 1) samples[at] = bytes.readInt16LE(at * 2) / 32_768;
  return samples;
}
