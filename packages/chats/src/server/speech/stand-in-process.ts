// Simulate the speech protocol without loading a runtime or model. The first sample selects the
// response for each clip.
import { DecodeRequestSchema, linesOf, type SpeechMessage } from "./process-messages";

const send = (message: SpeechMessage) => process.stdout.write(`${JSON.stringify(message)}\n`);

send({ type: "ready" });
for await (const line of linesOf(Bun.stdin.stream())) {
  const { id, sound } = DecodeRequestSchema.parse(JSON.parse(line));
  const bytes = Buffer.from(sound, "base64");
  const first = bytes.readInt16LE(0);
  if (first === 1) process.exit(7);
  if (first === 5) continue;
  if (first === 2) send({ type: "failed", id });
  else if (first === 3)
    await Bun.sleep(300).then(() => send({ type: "text", id, text: "late", ms: 1 }));
  else if (first === 4) send({ type: "text", id, text: JSON.stringify(process.env), ms: 1 });
  else send({ type: "text", id, text: `${bytes.length / 2} samples`, ms: 1 });
}
