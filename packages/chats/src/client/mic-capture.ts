export type MicrophoneProblem =
  "insecure-page" | "not-supported" | "denied" | "not-found" | "failed";

export class MicrophoneError extends Error {
  constructor(readonly problem: MicrophoneProblem) {
    super(`Microphone: ${problem}`);
    this.name = "MicrophoneError";
  }
}

export type Microphone = {
  /** Waits up to 500ms for the last samples before turning off the microphone. */
  stop(): Promise<void>;
  /** Microphone level from 0 (silence) to 1 (loudest). */
  level(): number;
};

export type MicrophoneHandlers = {
  /** Delivers 250ms of mono audio at 16 kHz. The last piece can be shorter. */
  onSound(piece: Int16Array<ArrayBuffer>): void;
  /** The microphone disconnected or otherwise stopped unexpectedly. */
  onLost(): void;
};

/** Checks browser support and page security without requesting microphone access. */
export function microphoneProblem(): MicrophoneProblem | null {
  if (!window.isSecureContext) return "insecure-page";
  const supported = "mediaDevices" in navigator && "AudioWorkletNode" in window;
  return supported ? null : "not-supported";
}

export async function openMicrophone(handlers: MicrophoneHandlers): Promise<Microphone> {
  const problem = microphoneProblem();
  if (problem) throw new MicrophoneError(problem);
  // Safari needs the audio context to start directly after a tap, before the first await.
  const context = new AudioContext();
  let stream: MediaStream | null = null;
  try {
    const granted = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    stream = granted;
    const { default: worklet } = await import("./pcm-worklet?worker&url");
    await context.audioWorklet.addModule(worklet);
    const node = new AudioWorkletNode(context, "nido-speech-sound", {
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: "explicit",
    });
    const flushed = Promise.withResolvers<void>();
    node.port.onmessage = ({ data }: MessageEvent<Int16Array<ArrayBuffer> | null>) => {
      if (data === null) flushed.resolve();
      else handlers.onSound(data);
    };
    const track = granted.getAudioTracks()[0];
    track?.addEventListener("ended", () => handlers.onLost());
    const source = context.createMediaStreamSource(granted);
    source.connect(node);
    const analyser = context.createAnalyser();
    analyser.fftSize = 1_024;
    source.connect(analyser);
    const heard = new Float32Array(analyser.fftSize);
    await context.resume();
    let stopped: Promise<void> | null = null;
    return {
      level: () => {
        analyser.getFloatTimeDomainData(heard);
        return loudness(heard);
      },
      stop: () =>
        (stopped ??= (async () => {
          node.port.postMessage(null);
          // A stalled worklet mustn't leave the microphone on.
          await Promise.race([flushed.promise, new Promise((done) => setTimeout(done, 500))]);
          await release(granted, context);
        })()),
    };
  } catch (error) {
    await release(stream, context);
    throw new MicrophoneError(problemOf(error));
  }
}

/** Map roughly −50 dB to 0 and −15 dB to 1 for the sound bars. */
export function loudness(samples: Float32Array): number {
  const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
  return Math.min(1, Math.max(0, (10 * Math.log10(power) + 50) / 35));
}

async function release(stream: MediaStream | null, context: AudioContext): Promise<void> {
  for (const track of stream?.getTracks() ?? []) track.stop();
  await context.close().catch(() => {});
}

function problemOf(error: unknown): MicrophoneProblem {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  return name === "NotFoundError" ? "not-found" : "failed";
}
