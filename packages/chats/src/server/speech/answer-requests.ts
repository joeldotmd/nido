import { linesOf, SpeechRequestSchema, type Decode, type SpeechMessage } from "./process-messages";
import { fastEnough, LiveWords, type Heard } from "./live-words";
import { sampleRate, Segments, type VoiceDetector } from "./segments";
import { transcribe, type Transcript } from "./transcript";

export type Speech = {
  detector(): VoiceDetector;
  decode(samples: Float32Array): Promise<Transcript>;
};

/**
 * The speech process and its test stand-in share this request loop.
 * `earlier` supplies saved timings for this model before the first decode.
 */
export async function answerRequests(
  earlier: readonly Decode[],
  load: () => Promise<Speech>,
): Promise<void> {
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
  const sessions = new Map<string, LiveWords>();
  const measured = [...earlier];
  let decodes: Decode[] = [];
  const timed = async (piece: Float32Array) => {
    const started = performance.now();
    const transcript = await transcribe(piece, decode);
    decodes.push({
      soundMs: tenths((piece.length / sampleRate) * 1_000),
      ms: tenths(performance.now() - started),
    });
    return transcript;
  };
  // Decodes run one at a time. Give waiting requests priority over previews.
  const wantsTail = (soundMs: number) =>
    queue.length === 0 && fastEnough([...measured, ...decodes], soundMs);
  send({ type: "ready" });

  for (;;) {
    const line = queue.shift();
    if (line === undefined) {
      await new Promise<void>((resolve) => (wake = resolve));
      continue;
    }
    const request = SpeechRequestSchema.parse(JSON.parse(line));
    const { id, session } = request;
    decodes = [];
    try {
      let heard: Heard = { text: "", tail: "" };
      if (request.type === "sound") {
        const words = sessions.get(session) ?? new LiveWords(new Segments(detector()), timed);
        sessions.set(session, words);
        heard = await words.hear(samplesOf(request.sound), wantsTail);
      } else {
        const words = sessions.get(session);
        sessions.delete(session);
        if (request.type === "finish" && words) heard.text = await words.finish();
      }
      measured.push(...decodes);
      measured.splice(0, measured.length - decodesKept);
      // Save timings with final words. Stop can reuse a preview without a new decode.
      const timings = decodes.length > 0 ? decodes : measured.slice(-1);
      send({ type: "text", id, ...heard, decodes: heard.text ? timings : [] });
    } catch {
      sessions.delete(session);
      send({ type: "failed", id });
    }
  }
}

/** Keep enough history to find short pieces after a run of longer ones. */
const decodesKept = 50;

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
