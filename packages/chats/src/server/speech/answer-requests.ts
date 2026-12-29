import { linesOf, SpeechRequestSchema, type Decode, type SpeechMessage } from "./process-messages";
import { sampleRate, Segments, type VoiceDetector } from "./segments";

export type Speech = {
  detector(): VoiceDetector;
  decode(samples: Float32Array): Promise<string>;
};

/** The speech process and its test stand-in share this request loop. */
export async function answerRequests(load: () => Promise<Speech>): Promise<void> {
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

  const { detector, decode } = await load();
  const sessions = new Map<string, Segments>();
  send({ type: "ready" });

  for (;;) {
    const line = queue.shift();
    if (line === undefined) {
      await new Promise<void>((resolve) => (wake = resolve));
      continue;
    }
    const request = SpeechRequestSchema.parse(JSON.parse(line));
    const { id, session } = request;
    try {
      let pieces: Float32Array[] = [];
      if (request.type === "sound") {
        const segments = sessions.get(session) ?? new Segments(detector());
        sessions.set(session, segments);
        pieces = segments.add(samplesOf(request.sound));
      } else {
        const last = request.type === "finish" ? sessions.get(session)?.finish() : null;
        sessions.delete(session);
        if (last) pieces = [last];
      }
      const texts: string[] = [];
      const decodes: Decode[] = [];
      for (const piece of pieces) {
        const started = performance.now();
        const text = await decode(piece);
        if (text) texts.push(text);
        decodes.push({
          soundMs: tenths((piece.length / sampleRate) * 1_000),
          ms: tenths(performance.now() - started),
        });
      }
      send({ type: "text", id, text: texts.join(" "), decodes });
    } catch {
      sessions.delete(session);
      send({ type: "failed", id });
    }
  }
}

const tenths = (ms: number) => Math.round(ms * 10) / 10;

function send(message: SpeechMessage): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function samplesOf(sound: string): Float32Array {
  const bytes = Buffer.from(sound, "base64");
  const samples = new Float32Array(Math.floor(bytes.length / 2));
  for (let at = 0; at < samples.length; at += 1) samples[at] = bytes.readInt16LE(at * 2) / 32_768;
  return samples;
}
