// Ignore the silence around each piece. The first nonzero sample selects the response,
// and the default reply counts only nonzero samples.
// With `--says`, even silence counts as speech and the response is always the supplied text.
import { answerRequests } from "./answer-requests";
import { SpeechStartSchema } from "./process-messages";

const says = process.argv.find((each) => each.startsWith("--says="))?.slice("--says=".length);

const start = SpeechStartSchema.parse(JSON.parse(process.argv.at(-1) ?? ""));

await answerRequests(start.decodes, async () => ({
  detector: () => (window) => says !== undefined || window.some((sample) => sample !== 0),
  decode: async (samples) => ({ text: await answer(samples), words: [] }),
}));

async function answer(samples: Float32Array): Promise<string> {
  if (says !== undefined) return says;
  const spoken = samples.filter((sample) => sample !== 0);
  const first = Math.round((spoken[0] ?? 0) * 32_768);
  if (first === 1) process.exit(7);
  if (first === 2) throw new Error("Failed on purpose.");
  if (first === 3) return Bun.sleep(300).then(() => "late");
  if (first === 4) return JSON.stringify(process.env);
  if (first === 6) return Bun.sleep(1_100).then(() => "slow");
  if (first === 7) return Bun.sleep(2_500).then(() => "slower");
  if (first === 5) await new Promise(() => {});
  return `${spoken.length} samples`;
}
