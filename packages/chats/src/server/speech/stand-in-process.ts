// Every nonzero sample counts as speech. The first one selects the response.
import { answerRequests } from "./answer-requests";

await answerRequests(async () => ({
  detector: () => (window) => window.some((sample) => sample !== 0),
  decode: async (samples) => {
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
