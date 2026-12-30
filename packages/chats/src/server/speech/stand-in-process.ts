// By default, every nonzero sample counts as speech. The first one selects the response.
// With `--says`, even silence counts as speech and the response is always the supplied text.
import { answerRequests } from "./answer-requests";

const says = process.argv.find((each) => each.startsWith("--says="))?.slice("--says=".length);

await answerRequests(async () => ({
  detector: () => (window) => says !== undefined || window.some((sample) => sample !== 0),
  decode: async (samples) => {
    if (says !== undefined) return says;
    const spoken = samples.filter((sample) => sample !== 0);
    const first = Math.round((spoken[0] ?? 0) * 32_768);
    if (first === 1) process.exit(7);
    if (first === 2) throw new Error("Failed on purpose.");
    if (first === 3) return Bun.sleep(300).then(() => "late");
    if (first === 4) return JSON.stringify(process.env);
    if (first === 5) await new Promise(() => {});
    return `${spoken.length} samples`;
  },
}));
