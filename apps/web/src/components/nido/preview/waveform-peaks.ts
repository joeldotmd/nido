/** The rate the browser decodes a file at for its waveform, in hertz. */
export const WAVEFORM_SAMPLE_RATE = 8000;
/** How many peaks a file's waveform keeps, whatever its length; bars are drawn from them. */
export const PEAK_COUNT = 1000;
/**
 * The largest file that gets a waveform, however short: the waveform downloads and decodes the
 * whole file, and uncompressed audio under the Waveform limit can be hundreds of MB.
 */
export const WAVEFORM_MAX_BYTES = 50 * 1_048_576;

/**
 * Whether a file gets a waveform: no larger than `WAVEFORM_MAX_BYTES` and no longer than
 * `limitSeconds`. An unknown length doesn't rule it out yet; an unknown size goes by length alone.
 */
export function fitsWaveform(
  bytes: number | null,
  seconds: number | null,
  limitSeconds: number,
): boolean {
  if (bytes !== null && bytes > WAVEFORM_MAX_BYTES) return false;
  return seconds === null || seconds <= limitSeconds;
}

/**
 * The loudest sample in each of `count` equal stretches of the sound, across every channel, scaled
 * so the loudest stretch is 1. Silence stays at 0.
 */
export function peaksOf(channels: readonly Float32Array[], count = PEAK_COUNT): number[] {
  const length = Math.max(0, ...channels.map((channel) => channel.length));
  if (length === 0) return [];
  const stretches = Math.min(count, length);
  const peaks = Array.from({ length: stretches }, () => 0);
  for (const channel of channels) {
    for (let index = 0; index < channel.length; index += 1) {
      const stretch = Math.floor((index * stretches) / length);
      const sample = Math.abs(channel[index] ?? 0);
      if (sample > (peaks[stretch] ?? 0)) peaks[stretch] = sample;
    }
  }
  const loudest = Math.max(...peaks);
  return loudest > 0 ? peaks.map((peak) => peak / loudest) : peaks;
}

/** `peaks` for `bars` bars: each bar is the loudest of the peaks under it. */
export function barHeights(peaks: readonly number[], bars: number): number[] {
  if (bars <= 0) return [];
  if (peaks.length === 0) return Array.from({ length: bars }, () => 0);
  return Array.from({ length: bars }, (_, bar) => {
    const start = Math.floor((bar * peaks.length) / bars);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * peaks.length) / bars));
    return Math.max(...peaks.slice(start, end));
  });
}

/** Downloads the file at `url` and decodes it at `WAVEFORM_SAMPLE_RATE` for its peaks. */
export async function decodePeaks(url: string, signal: AbortSignal): Promise<number[]> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`The file answered ${response.status}.`);
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  // Decoding resamples to the context's rate; one frame is enough, as nothing is rendered.
  const context = new OfflineAudioContext(1, 1, WAVEFORM_SAMPLE_RATE);
  const sound = await context.decodeAudioData(bytes);
  const channels = Array.from({ length: sound.numberOfChannels }, (_, index) =>
    sound.getChannelData(index),
  );
  return peaksOf(channels);
}
