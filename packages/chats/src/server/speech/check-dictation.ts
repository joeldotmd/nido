// Send a WAV file to a running API at speaking speed and print when each transcript arrives.
import { readFile } from "node:fs/promises";
import { SpeechSound } from "../../client/pcm";
import { DictatedTextSchema, DictationStartedSchema } from "../../contract";
import { sampleRate } from "./segments";

const [server, file] = process.argv.slice(2);
if (!server || !file) {
  console.error("Usage: bun check-dictation.ts <API address> <mono 16-bit WAV file>");
  process.exit(1);
}

const pieceSamples = sampleRate / 4;
const pieces: Int16Array<ArrayBuffer>[] = [];
const wav = await readFile(file);
const data = wav.subarray(wav.indexOf("data") + 8);
const sound = new SpeechSound(wav.readUInt32LE(24), sampleRate, pieceSamples, (piece) =>
  pieces.push(piece),
);
sound.add(
  Float32Array.from(
    { length: Math.floor(data.length / 2) },
    (_, at) => data.readInt16LE(at * 2) / 32_768,
  ),
);
sound.flush();

const dictations = new URL("/v1/chats/speech/dictations", server);
async function post(path: string, body?: Blob): Promise<unknown> {
  const response = await fetch(`${dictations}${path}`, {
    method: "POST",
    ...(body && {
      headers: { "content-type": "application/octet-stream" },
      body,
    }),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.json();
}

const loading = performance.now();
const { id } = DictationStartedSchema.parse(await post(""));
console.log(`Ready after ${seconds(performance.now() - loading)}`);

const started = performance.now();
const print = (answer: unknown) => {
  const { text, tail } = DictatedTextSchema.parse(answer);
  if (text) console.log(`${seconds(performance.now() - started)}  ${text}`);
  if (tail) console.log(`${seconds(performance.now() - started)}  … ${tail}`);
};
let sent = 0;
while (sent < pieces.length) {
  const spokenAt = started + ((sent + 1) * pieceSamples * 1_000) / sampleRate;
  await Bun.sleep(Math.max(0, spokenAt - performance.now()));
  // Like the browser, send all audio that accumulated during the last request together.
  const spoken = Math.floor(((performance.now() - started) * sampleRate) / 1_000 / pieceSamples);
  const waiting = pieces.slice(sent, Math.max(spoken, sent + 1));
  sent += waiting.length;
  print(await post(`/${id}/sound`, new Blob(waiting)));
}
const stopped = performance.now();
print(await post(`/${id}/finish`));
console.log(`Finished ${seconds(performance.now() - stopped)} after the end`);

function seconds(ms: number): string {
  return `${(ms / 1_000).toFixed(2)} s`;
}
